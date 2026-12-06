// Conversation and offer routes (#102, #104). Chats are stored in MongoDB when the
// database is connected (#210), otherwise in the shared mock data store; see
// services/conversations.js. Responses keep the same shape either way.
import { Router } from "express";
import { body } from "express-validator";
import { earliestToday } from "./bookings.js";
import { bodyId, calendarDate, validateRequest } from "../middleware/validateRequest.js";
import { chatStore, findListing, haveBooking, MAX_MESSAGE_LENGTH, roundCents } from "../services/conversations.js";

export const conversationsRouter = Router();

const lastSentAt = (conversation) => Date.parse(conversation.messages.at(-1)?.sentAt) || 0;
const isIdParam = (value) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));

// Request shapes are checked with the shared express-validator middleware (#200)
// before any database read or write. Routes read only request.validated. Extra
// fields (a submitted sender, ID or status) are ignored, as before.
const messageText = (chain, requiredMessage) => chain
  .isString().withMessage(requiredMessage).bail()
  .trim()
  .isLength({ max: MAX_MESSAGE_LENGTH }).withMessage(`Use at most ${MAX_MESSAGE_LENGTH} characters.`);

const validateStart = validateRequest([
  bodyId("listingId").withMessage("A positive integer listingId is required."),
  body("participantId").isString().withMessage("participantId is required.").bail()
    .trim().notEmpty().withMessage("participantId is required.").bail()
    .isLength({ max: 100 }).withMessage("participantId is too long."),
  messageText(body("text").optional(), "Message text must be text."),
], { message: "Invalid conversation details." });

const validateMessage = validateRequest([
  messageText(body("text"), "Message text is required.")
    .bail().notEmpty().withMessage("Message text is required."),
], { message: "Invalid message." });

const validateOffer = validateRequest([
  body("totalPrice").custom((value) => Number.isFinite(value) && value >= 0)
    .withMessage("totalPrice must be a number of 0 or more."),
  calendarDate("startDate"),
  calendarDate("endDate"),
], { message: "Invalid offer details." });

conversationsRouter.use((request, _response, next) => {
  request.chats = chatStore(request.app);
  next();
});

// Unknown and malformed IDs get the same 404, so IDs can't be probed.
conversationsRouter.param("id", async (request, response, next, id) => {
  const conversation = isIdParam(id) ? await request.chats.find(Number(id)) : null;
  if (!conversation) return response.status(404).json({ error: "Conversation not found." });
  if (!conversation.participantIds.includes(request.currentUserId)) {
    return response.status(403).json({ error: "You can only open your own conversations." });
  }
  request.conversation = conversation;
  next();
});

// Inbox: the current user's conversations, newest message first.
conversationsRouter.get("/", async (request, response) => {
  const conversations = await request.chats.forUser(request.currentUserId);
  response.json([...conversations].sort((a, b) => lastSentAt(b) - lastSentAt(a)));
});

// Opens a chat with another student about a listing, reusing an existing one. A student
// can message the owner of a published listing; either person in a booking can message
// the other about that listing, even if it is no longer published. Owners can't message
// students they have no booking with. The first message is optional.
conversationsRouter.post("/", validateStart, async (request, response) => {
  const { listingId, participantId, text } = request.validated.body;
  const { currentUserId, chats, app } = request;
  if (participantId === currentUserId) {
    return response.status(400).json({ error: "You cannot message yourself." });
  }

  const listing = await findListing(app, listingId);
  if (!listing) return response.status(404).json({ error: "Listing not found." });
  // The other student must be a real account (the users collection once connected).
  if (!(await app.locals.accounts.findById(participantId))) {
    return response.status(404).json({ error: "Student not found." });
  }

  const pair = [currentUserId, participantId];
  let conversation = await chats.findBetween(listing.id, pair);
  let created = false;

  if (!conversation) {
    const messagingOwner = listing.ownerId === participantId;
    if (!(messagingOwner && listing.status === "published") && !(await haveBooking(app, listing.id, pair))) {
      return response.status(403).json({
        error: "You can only message the owner of a published listing or someone you have a booking with.",
      });
    }
    ({ conversation, created } = await chats.create({ listingId: listing.id, participantIds: pair }));
  }

  if (text) await chats.addText(conversation, currentUserId, text);
  response.status(created ? 201 : 200).json(conversation);
});

conversationsRouter.get("/:id", (request, response) => {
  response.json(request.conversation);
});

// The server sets the ID, sender, and time. Other submitted fields are ignored.
conversationsRouter.post("/:id/messages", validateMessage, async (request, response) => {
  const { text } = request.validated.body;
  const message = await request.chats.addText(request.conversation, request.currentUserId, text);
  response.status(201).json(message);
});

conversationsRouter.post("/:id/offers", validateOffer, async (request, response) => {
  const { totalPrice, startDate, endDate } = request.validated.body;
  if (endDate <= startDate) {
    return response.status(400).json({ error: "startDate and endDate must be YYYY-MM-DD, with endDate after startDate." });
  }
  if (startDate < earliestToday()) {
    return response.status(400).json({ error: "startDate cannot be in the past." });
  }
  // A huge total can round to Infinity, which would make the stored data invalid.
  const total = roundCents(totalPrice);
  if (!Number.isFinite(total)) return response.status(400).json({ error: "Offer total is too large." });

  const offer = await request.chats.addOffer(request.conversation, request.currentUserId, {
    totalPrice: total, startDate, endDate,
  });
  response.status(201).json(offer);
});

// Only the other participant can answer an offer, and only while it is pending.
// Sends the error response and returns null when the offer cannot be answered.
function answerableOffer(request, response) {
  const offer = request.conversation.messages.find((message) =>
    String(message.id) === request.params.messageId && message.type === "offer");
  if (!offer) {
    response.status(404).json({ error: "Offer not found." });
    return null;
  }
  if (offer.senderId === request.currentUserId) {
    response.status(403).json({ error: "You cannot answer your own offer." });
    return null;
  }
  if (offer.status !== "pending") {
    response.status(409).json({ error: `Offer is already ${offer.status}.` });
    return null;
  }
  return offer;
}

// Someone answered the offer between loading it and saving the answer.
async function alreadyAnswered(request, response, offer) {
  const current = await request.chats.find(request.conversation.id);
  const status = current?.messages.find((message) => message.id === offer.id)?.status ?? "answered";
  return response.status(409).json({ error: `Offer is already ${status}.` });
}

// Booking IDs are reserved before the offer is answered, so two different offers
// accepted at the same moment can't get the same ID. With the database this is the
// shared booking counter, which the Booking collection also uses. Without it, the ID
// is claimed in the same step it is chosen. An acceptance that loses leaves a gap,
// never a booking.
async function reserveBookingId(app, rentals) {
  const { database } = app.locals;
  if (database?.allocateId) return database.allocateId("booking");
  const id = Math.max(0, app.locals.lastChatBookingId ?? 0, ...rentals.map((item) => item.id)) + 1;
  app.locals.lastChatBookingId = id;
  return id;
}

// Both students agreed in chat, so the offer becomes a confirmed booking. It uses
// the same fields as POST /api/bookings, with the total from the offer. The booking
// itself still goes to the shared store until bookings move to MongoDB (#211).
conversationsRouter.post("/:id/offers/:messageId/accept", async (request, response) => {
  const offer = answerableOffer(request, response);
  if (!offer) return;
  if (offer.startDate < earliestToday()) {
    return response.status(409).json({ error: "This offer's dates have already passed." });
  }

  const { conversation, app } = request;
  const listing = await findListing(app, conversation.listingId);
  if (listing?.status !== "published") {
    return response.status(409).json({ error: "This listing is no longer available." });
  }

  const data = await app.locals.mockDataStore.load();
  const booking = {
    id: await reserveBookingId(app, data.rentals),
    listingId: listing.id,
    ownerId: listing.ownerId,
    borrowerId: conversation.participantIds.find((id) => id !== listing.ownerId),
    startDate: offer.startDate,
    endDate: offer.endDate,
    status: "confirmed",
    terms: { pricePerDay: listing.price, rentalTerms: listing.rentalTerms, message: "Terms agreed in chat." },
    totalPrice: offer.totalPrice,
    createdAt: new Date().toISOString().slice(0, 10),
    extensionRequest: null,
  };
  const accepted = await request.chats.answerOffer(conversation, offer.id, { status: "accepted", bookingId: booking.id });
  if (!accepted) return alreadyAnswered(request, response, offer);
  data.rentals.push(booking);
  response.status(201).json({ offer: accepted, booking });
});

conversationsRouter.post("/:id/offers/:messageId/decline", async (request, response) => {
  const offer = answerableOffer(request, response);
  if (!offer) return;
  const declined = await request.chats.answerOffer(request.conversation, offer.id, { status: "declined" });
  if (!declined) return alreadyAnswered(request, response, offer);
  response.json(declined);
});
