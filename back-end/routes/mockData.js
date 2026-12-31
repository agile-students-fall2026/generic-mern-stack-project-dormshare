// Shared bootstrap for pages that still read from the frontend's cache. Every
// feature is read from MongoDB when its model is registered, and only records the
// current user may see are sent (#219). The in-memory store is only read without
// the database (unit tests); the running server never loads it.
import { hasDeletedListingHistory } from "../../shared/deletedListing.mjs";
import { Router } from "express";
import { publicChat } from "../services/messageReferences.js";
import { chatStore } from "../services/conversations.js";
import { itemRequestForViewer, itemRequestStore } from "../services/itemRequests.js";
import { reviewStore } from "../services/reviews.js";
import { publicDisplayName } from "../services/publicUser.js";

export const mockDataRouter = Router();

const sameId = (a, b) => String(a) === String(b);
const plain = (documents) => documents.map((document) => document.toJSON());

// The current user's bookings, as owner or borrower (#207, #211).
async function rentalsFor(app, userId, shared) {
  if (!userId) return [];
  const Booking = app.locals.database?.models?.Booking;
  if (Booking) return plain(await Booking.find({ $or: [{ ownerId: userId }, { borrowerId: userId }] }).sort({ id: 1 }));
  return (await shared()).rentals.filter((item) => [item.ownerId, item.borrowerId].includes(userId));
}

// Published listings, the user's own, and any other listing one of their bookings
// or chats is about, so those pages can still show its title (#205).
async function listingsFor(app, userId, referenced, shared) {
  const Listing = app.locals.database?.models?.Listing;
  if (Listing) {
    const visible = [{ status: "published" }];
    if (userId) visible.push({ ownerId: userId });
    if (referenced.size) visible.push({ id: { $in: [...referenced] } });
    return plain(await Listing.find({ $or: visible }).sort({ id: 1 }));
  }
  return (await shared()).listings.filter((item) =>
    item.status === "published" || (userId && item.ownerId === userId) || referenced.has(item.id));
}

// A review belongs with a completed booking between the same two students. Anything
// that doesn't line up with the bookings sent here is left out, so one stray record
// can't make the frontend reject the whole bootstrap.
const matchesBooking = (review, bookings) => {
  const booking = bookings.get(review.bookingId);
  const participants = [booking?.ownerId, booking?.borrowerId];
  return booking?.status === "completed" &&
    participants.includes(review.reviewerId) && participants.includes(review.reviewedUserId);
};

mockDataRouter.get("/mock-data", async (request, response) => {
  const { app } = request;
  // Only a fallback without the matching model (unit tests) reads the in-memory store.
  const shared = () => app.locals.mockDataStore.load();
  response.set("Cache-Control", "no-store");
  const userId = request.authenticatedUserId;

  const [bookings, conversations] = await Promise.all([
    rentalsFor(app, userId, shared),
    userId ? chatStore(app).forUser(userId) : [],
  ]);
  const referencedListings = new Set([...bookings, ...conversations].map((item) => item.listingId).filter((id) => id != null));
  const listings = await listingsFor(app, userId, referencedListings, shared);
  // A booking whose listing is missing would make the whole bootstrap invalid.
  const listingOwners = new Map(listings.map((listing) => [listing.id, listing.ownerId]));
  const rentals = bookings.filter((rental) => sameId(listingOwners.get(rental.listingId), rental.ownerId) ||
    (!listingOwners.has(rental.listingId) && hasDeletedListingHistory(rental)));
  const rentalsById = new Map(rentals.map((rental) => [rental.id, rental]));

  // Only the user's own item requests and the ones they responded to (#212). The
  // board and request pages load other requests from their own APIs.
  const visibleChats = new Map(conversations.map((chat) => [chat.id, chat]));
  const itemRequests = userId ? (await itemRequestStore(app).visibleTo(userId)).map((item) => {
    const visible = itemRequestForViewer(item, userId);
    return { ...visible, responses: visible.responses.filter((reply) => {
      const chat = visibleChats.get(reply.conversationId);
      return chat && reply.messageIds.every((id) => chat.messages.some((message) => message.id === id && message.senderId === reply.responderId));
    }) };
  }) : [];

  // Reviews of the bookings sent here (#216).
  const reviews = await reviewStore(app).forBookings([...rentalsById.keys()]);

  // Public names only. With persisted accounts (#201) the directory comes from the
  // users collection, not the Mockaroo sample users. Signed-out visitors only get the
  // owners of the listings sent here; signed-in students also need other students'
  // names for the requests board and request pages.
  const { accounts } = app.locals;
  const owners = userId ? undefined : [...new Set(listings.map((listing) => String(listing.ownerId)))];
  const directory = accounts.persistent
    ? await accounts.directory(owners)
    : (await shared()).users.filter((user) => !owners || owners.includes(String(user.id)));

  // Quick Borrow requests are no longer sent: the board loads them from MongoDB
  // through /api/requests-board (#213), and no page reads them from here.
  response.json({
    users: directory.map((user) => ({ id: user.id,
      name: publicDisplayName(user),
      ...(user.completedRentals == null ? {} : { completedRentals: user.completedRentals }),
    })),
    listings, rentals, conversations: await Promise.all(conversations.map((chat) => publicChat(app, chat))), itemRequests,
    reviews: reviews.filter((review) => matchesBooking(review, rentalsById)),
  });
});
