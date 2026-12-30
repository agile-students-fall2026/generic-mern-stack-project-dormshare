import { validReference } from "../services/messageReferences.js";
import { validateMockData } from "../../shared/validateMockData.mjs";
import { reportReasons } from "../../shared/options.mjs";
import { isCalendarDate, isPositiveId } from "../middleware/validateRequest.js";

export class SeedError extends Error {
  constructor(message) { super(message); this.name = "SeedError"; }
}

// Order follows dependencies. Bookings may refer forward to an offer Message;
// all inserts are committed together in one transaction with traffic stopped.
export const seedDefinitions = [
  { source: "users", model: "User", collection: "users", key: ["id"], bindings: ["kind"] },
  { source: "listings", model: "Listing", collection: "listings", key: ["id"], sequence: "listing", bindings: ["ownerId"] },
  { source: "rentals", model: "Booking", collection: "bookings", key: ["id"], sequence: "booking", bindings: ["listingId", "ownerId", "borrowerId"] },
  { source: "conversations", model: "Conversation", collection: "conversations", key: ["id"], sequence: "conversation", bindings: ["listingId", "participantKey"] },
  { source: "messages", model: "Message", collection: "messages", key: ["id"], sequence: "message", bindings: ["conversationId", "senderId", "type"] },
  { source: "itemRequests", model: "ItemRequest", collection: "itemRequests", key: ["id"], sequence: "itemRequest", bindings: ["requesterId"] },
  { source: "quickBorrowRequests", model: "QuickBorrowRequest", collection: "quickBorrowRequests", key: ["id"], sequence: "quickBorrowRequest", bindings: ["requesterId"] },
  { source: "reviews", model: "Review", collection: "reviews", key: ["id"], sequence: "review", bindings: ["bookingId", "reviewerId", "reviewedUserId"] },
  { source: "savedItems", model: "SavedItem", collection: "savedItems", key: ["userId", "listingId"], bindings: [] },
  { source: "notificationReads", model: "NotificationRead", collection: "notificationReads", key: ["userId", "notificationId"], bindings: [] },
  { source: "reports", model: "Report", collection: "reports", key: ["id"], sequence: "report", bindings: ["reporterId", "rentalId", "listingId", "conversationId"] },
];

const fields = {
  users: "id kind name displayName campusArea emailVerified authVersion",
  listings: "id ownerId title category description price image rentalTerms status createdAt updatedAt",
  rentals: "id listingId ownerId borrowerId startDate endDate status totalPrice terms createdAt extensionSequence extensionRequest pickupCheck returnCheck sourceOfferId",
  conversations: "id listingId participantIds messages createdAt updatedAt",
  messages: "id senderId type text sentAt totalPrice startDate endDate status bookingId sourceRequestId reference",
  reviews: "id bookingId reviewerId reviewedUserId communicationRating itemCareRating overallRating comment createdAt",
  itemRequests: "id requesterId itemName neededBy neededUntil approximateArea targetPrice details status createdAt responses",
  quickBorrowRequests: "id requesterId itemName neededBy neededTime borrowDuration approximateArea details status createdAt",
  savedItems: "userId listingId createdAt",
  notificationReads: "userId notificationId readAt",
  reports: "id reporterId rentalId listingId conversationId reason description imageName status createdAt",
};
const object = (value) => value && typeof value === "object" && !Array.isArray(value);
const text = (value) => typeof value === "string" && value.trim().length > 0;
const timestamp = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().replace(".000Z", "Z") === value.replace(".000Z", "Z");
};
const dateRange = (start, end) => isCalendarDate(start) && isCalendarDate(end) && end > start;
const ensure = (condition) => { if (!condition) throw new SeedError("Invalid demo fixtures. Check field types, dates, unique IDs and related records."); };
const onlyFields = (record, allowed) => ensure(object(record) && Object.keys(record).every((key) => allowed.split(" ").includes(key)));

export function prepareFixtures(input) {
  ensure(object(input));
  ensure(Object.keys(input).every((key) => key !== "messages" && Object.hasOwn(fields, key)));
  const fixtures = structuredClone(input);
  for (const source of Object.keys(fields).filter((key) => key !== "messages")) {
    fixtures[source] ??= [];
    ensure(Array.isArray(fixtures[source]));
    for (const record of fixtures[source]) onlyFields(record, fields[source]);
  }
  try { validateMockData(fixtures); } catch { ensure(false); }

  const userIds = new Set(fixtures.users.map((record) => record.id));
  const listings = new Map(fixtures.listings.map((record) => [record.id, record]));
  const bookings = new Map(fixtures.rentals.map((record) => [record.id, record]));
  const conversations = new Map(fixtures.conversations.map((record) => [record.id, record]));
  const messages = new Map();
  const participantKeys = new Set();

  for (const user of fixtures.users) {
    ensure(user.kind === "demo" && !user.id.startsWith("account-") &&
      Number.isSafeInteger(user.authVersion) && user.authVersion >= 0 && user.emailVerified === false &&
      text(user.displayName) && text(user.campusArea));
  }
  for (const listing of fixtures.listings) {
    ensure(listing.image === undefined || text(listing.image));
    for (const key of ["createdAt", "updatedAt"]) ensure(listing[key] === undefined || timestamp(listing[key]));
  }
  for (const booking of fixtures.rentals) {
    ensure(booking.borrowerId !== booking.ownerId && dateRange(booking.startDate, booking.endDate));
    ensure(booking.createdAt === undefined || isCalendarDate(booking.createdAt));
    ensure(booking.extensionSequence === undefined || (Number.isSafeInteger(booking.extensionSequence) && booking.extensionSequence >= 0));
    onlyFields(booking.terms, "pricePerDay rentalTerms message");
    ensure(Number.isFinite(booking.terms.pricePerDay) && booking.terms.pricePerDay >= 0);
    if (booking.extensionRequest != null) {
      onlyFields(booking.extensionRequest, "newEndDate status resolvedAt");
      ensure(booking.extensionRequest.resolvedAt === undefined || timestamp(booking.extensionRequest.resolvedAt));
      ensure(booking.extensionRequest.status !== "cancelled" || booking.status === "completed");
      ensure(isCalendarDate(booking.extensionRequest.newEndDate) && ["pending", "approved", "declined", "cancelled"].includes(booking.extensionRequest.status) &&
        (booking.extensionRequest.status === "approved" ? booking.extensionRequest.newEndDate === booking.endDate : booking.extensionRequest.newEndDate > booking.endDate));
    }
    for (const key of ["pickupCheck", "returnCheck"]) if (booking[key] != null) {
      const check = booking[key];
      onlyFields(check, "condition accessoriesComplete notes confirmedBy confirmedAt");
      ensure(["As described", "Minor wear", "Damaged"].includes(check.condition) &&
        typeof check.accessoriesComplete === "boolean" && typeof check.notes === "string" &&
        check.confirmedBy === (key === "pickupCheck" ? booking.borrowerId : booking.ownerId) && timestamp(check.confirmedAt));
    }
  }
  for (const conversation of fixtures.conversations) {
    ensure(isPositiveId(conversation.id) && conversation.participantIds[0] !== conversation.participantIds[1] &&
      (conversation.listingId === null || conversation.participantIds.includes(listings.get(conversation.listingId)?.ownerId)));
    const participantKey = JSON.stringify([...conversation.participantIds].sort());
    const key = JSON.stringify([conversation.listingId, participantKey]);
    ensure(!participantKeys.has(key));
    participantKeys.add(key);
    for (const key of ["createdAt", "updatedAt"]) ensure(conversation[key] === undefined || timestamp(conversation[key]));
    for (const message of conversation.messages) {
      onlyFields(message, fields.messages);
      ensure(isPositiveId(message.id) && !messages.has(message.id) && timestamp(message.sentAt));
      if (message.reference !== undefined) {
        ensure(validReference(message.reference));
        const source = message.reference.type === "listing" ? listings.get(message.reference.id) :
          fixtures[message.reference.type === "quick" ? "quickBorrowRequests" : "itemRequests"].find((record) => record.id === message.reference.id);
        ensure(source && conversation.participantIds.includes(source.ownerId ?? source.requesterId));
      }
      if (message.type === "text") {
        ensure(text(message.text) && ["totalPrice", "startDate", "endDate", "status", "bookingId", "sourceRequestId"].every((field) => message[field] === undefined));
      } else {
        ensure(conversation.listingId !== null && message.totalPrice >= 0 && dateRange(message.startDate, message.endDate) && message.text === undefined);
        if (message.sourceRequestId !== undefined) {
          const source = bookings.get(message.sourceRequestId);
          ensure(isPositiveId(message.sourceRequestId) && source && source.listingId === conversation.listingId &&
            conversation.participantIds.includes(source.ownerId) && conversation.participantIds.includes(source.borrowerId) &&
            (message.status !== "accepted" || source.id === message.bookingId));
        }
        if (message.status === "accepted") {
          const booking = bookings.get(message.bookingId);
          ensure(booking && booking.listingId === conversation.listingId &&
            conversation.participantIds.includes(booking.ownerId) && conversation.participantIds.includes(booking.borrowerId) &&
            booking.sourceOfferId === message.id && booking.totalPrice === message.totalPrice &&
            booking.startDate === message.startDate && booking.endDate === message.endDate);
        } else ensure(message.bookingId === undefined);
      }
      messages.set(message.id, { ...message, conversationId: conversation.id });
    }
    conversation.participantKey = participantKey;
    delete conversation.messages;
  }
  ensure(conversations.size === fixtures.conversations.length);
  for (const booking of fixtures.rentals) if (booking.sourceOfferId !== undefined) {
    const offer = messages.get(booking.sourceOfferId);
    ensure(offer?.type === "offer" && offer.status === "accepted" && offer.bookingId === booking.id);
  }
  for (const review of fixtures.reviews) ensure(isCalendarDate(review.createdAt));
  for (const request of fixtures.itemRequests) {
    ensure(dateRange(request.neededBy, request.neededUntil) && timestamp(request.createdAt));
    const responders = new Set();
    for (const response of request.responses) {
      onlyFields(response, "responderId conversationId messageIds");
      const conversation = conversations.get(response.conversationId);
      ensure(response.responderId !== request.requesterId && !responders.has(response.responderId) &&
        conversation.participantIds.includes(request.requesterId) && conversation.participantIds.includes(response.responderId) &&
        response.messageIds.length > 0 && new Set(response.messageIds).size === response.messageIds.length);
      responders.add(response.responderId);
    }
  }
  for (const request of fixtures.quickBorrowRequests) ensure(isCalendarDate(request.neededBy) && timestamp(request.createdAt) &&
    ["open", "closed"].includes(request.status) && text(request.neededTime) && text(request.borrowDuration));
  for (const saved of fixtures.savedItems) ensure(userIds.has(saved.userId) && listings.has(saved.listingId) &&
    saved.userId !== listings.get(saved.listingId).ownerId && timestamp(saved.createdAt));
  for (const read of fixtures.notificationReads) {
    const match = /^message-([1-9]\d*)-([1-9]\d*)$/.exec(read.notificationId);
    const message = match && messages.get(Number(match[2]));
    const rentalMatch = /^rental-([1-9]\d*)-(?:requested|declined|confirmed|active|completed|cancelled|extension_requested-\d+|overdue-\d{4}-\d{2}-\d{2}|extension-(?:approved|declined)-\d{4}-\d{2}-\d{2}(?:-\d+)?)$/.exec(read.notificationId);
    const booking = rentalMatch && bookings.get(Number(rentalMatch[1]));
    ensure(userIds.has(read.userId) && timestamp(read.readAt) && ((message &&
      message.conversationId === Number(match[1]) && conversations.get(message.conversationId).participantIds.includes(read.userId) &&
      message.senderId !== read.userId) || (booking && [booking.ownerId, booking.borrowerId].includes(read.userId))));
  }
  for (const report of fixtures.reports) {
    ensure(typeof report.id === "string" && /^DS-[1-9]\d*$/.test(report.id) && isPositiveId(Number(report.id.slice(3))) &&
      userIds.has(report.reporterId) && reportReasons.includes(report.reason) && text(report.description) && report.description.length <= 2000 &&
      typeof report.imageName === "string" && report.imageName.length <= 255 && !/[\\/<>\u0000-\u001f]/.test(report.imageName) &&
      report.status === "awaiting moderator review" && timestamp(report.createdAt));
    const links = [];
    if (report.rentalId !== undefined) {
      const booking = bookings.get(report.rentalId);
      ensure(booking && [booking.ownerId, booking.borrowerId].includes(report.reporterId));
      links.push(booking.listingId);
    }
    if (report.conversationId !== undefined) {
      const conversation = conversations.get(report.conversationId);
      ensure(conversation?.participantIds.includes(report.reporterId));
      if (conversation.listingId !== null) links.push(conversation.listingId);
    }
    if (report.listingId !== undefined) {
      const listing = listings.get(report.listingId);
      ensure(listing && (links.length > 0 || listing.status === "published" || listing.ownerId === report.reporterId));
      links.push(report.listingId);
    }
    ensure(links.every((id) => id === links[0]));
  }
  fixtures.messages = [...messages.values()];
  for (const definition of seedDefinitions) {
    const records = fixtures[definition.source];
    const keys = records.map((record) => JSON.stringify(definition.key.map((key) => record[key])));
    ensure(new Set(keys).size === records.length);
  }
  return fixtures;
}
