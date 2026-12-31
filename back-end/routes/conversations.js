// Conversation and offer routes (#102, #104). Chats are stored in MongoDB when the
// database is connected (#210), otherwise in the shared mock data store; see
// services/conversations.js. Responses keep the same shape either way.
import { HttpError } from "../errors.js";
import { addReferencedText, publicChat, referenceBody, requireReference, resolveReference } from "../services/messageReferences.js";
import { Router } from "express";
import { body } from "express-validator";
import { bookingStore, DATES_TAKEN, earliestToday } from "./bookings.js";
import { calendarDate, validateRequest } from "../middleware/validateRequest.js";
import { chatStore, findListing, haveBooking, listingStatuses, MAX_MESSAGE_LENGTH, roundCents } from "../services/conversations.js";
import { itemRequestStore } from "../services/itemRequests.js";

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
  body("listingId").if((_value, { req }) => req.body?.listingId !== undefined || !req.body?.reference)
    .custom((value) => Number.isSafeInteger(value) && value > 0).withMessage("A positive integer listingId is required."),
  referenceBody(),
  body("participantId").isString().withMessage("participantId is required.").bail()
    .trim().notEmpty().withMessage("participantId is required.").bail()
    .isLength({ max: 100 }).withMessage("participantId is too long."),
  messageText(body("text").optional(), "Message text must be text."),
], { message: "Invalid conversation details." });

const validateMessage = validateRequest([
  referenceBody(),
  messageText(body("text"), "Message text is required.")
    .bail().notEmpty().withMessage("Message text is required."),
], { message: "Invalid message." });

const validateOffer = validateRequest([
  referenceBody(),
  body("totalPrice").custom((value) => Number.isFinite(value) && value >= 0)
    .withMessage("totalPrice must be a number of 0 or more."),
  body("sourceRequestId").optional().custom((value) => Number.isSafeInteger(value) && value > 0)
    .withMessage("sourceRequestId must be a positive integer."),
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

// Whether each chat's item is still up, read fresh on every inbox load and refresh so a
// change by the other person shows without signing in again. "listing_unavailable":
// the listing is paused, a draft or gone. "request_closed": the chat answered an item
// request that is now closed. Direct chats have no item, so they get null.
async function chatAvailability(app, conversations) {
  const listingIds = [...new Set(conversations.map((chat) => chat.listingId).filter((id) => id != null))];
  const [statuses, closedChats] = await Promise.all([
    listingStatuses(app, listingIds),
    itemRequestStore(app).closedResponseChats(conversations.map((chat) => chat.id)),
  ]);
  return (chat) => {
    if (chat.listingId == null) return null;
    if (statuses.get(chat.listingId) !== "published") return "listing_unavailable";
    return closedChats.has(String(chat.id)) ? "request_closed" : "available";
  };
}

// Inbox: the current user's conversations, newest message first, each with its availability.
conversationsRouter.get("/", async (request, response) => {
  const conversations = await request.chats.forUser(request.currentUserId);
  const availability = await chatAvailability(request.app, conversations);
  response.json(await Promise.all([...conversations].sort((a, b) => lastSentAt(b) - lastSentAt(a))
    .map(async (chat) => ({ ...await publicChat(request.app, chat), availability: availability(chat) }))));
});

// Opens a chat with another student about a listing, reusing an existing one. A student
// can message the owner of a published listing; either person in a booking can message
// the other about that listing, even if it is no longer published. Owners can't message
// students they have no booking with. The first message is optional.
conversationsRouter.post("/", validateStart, async (request, response) => {
  const { listingId, participantId, text, reference } = request.validated.body;
  const { currentUserId, chats, app } = request;
  if (participantId === currentUserId) {
    return response.status(400).json({ error: "You cannot message yourself." });
  }

  const pair = [currentUserId, participantId];
  if (listingId === undefined) {
    if (!["quick", "item"].includes(reference?.type)) throw new HttpError(400, "A request reference is required for a direct chat.");
    // Direct starts must target the actual requester, never an arbitrary account.
    await requireReference(app, reference, { participantIds: [participantId] });
  }
  const listing = listingId === undefined ? null : await findListing(app, listingId);
  if (listingId !== undefined && !listing) return response.status(404).json({ error: "Listing not found." });
  if (reference) await requireReference(app, reference, { participantIds: pair });
  // The other student must be a real account (the users collection once connected).
  if (!(await app.locals.accounts.findById(participantId))) {
    return response.status(404).json({ error: "Student not found." });
  }

  let conversation = await chats.findBetween(listing?.id ?? null, pair);
  let created = false;

  if (!conversation) {
    const messagingOwner = listing?.ownerId === participantId;
    if (listing && !(messagingOwner && listing.status === "published") && !(await haveBooking(app, listing.id, pair))) {
      return response.status(403).json({
        error: "You can only message the owner of a published listing or someone you have a booking with.",
      });
    }
    ({ conversation, created } = await chats.create({ listingId: listing?.id ?? null, participantIds: pair }));
  }

  if (text) await addReferencedText(app, chats, conversation, currentUserId, text, reference);
  response.status(created ? 201 : 200).json(await publicChat(app, text ? await chats.find(conversation.id) : conversation));
});

conversationsRouter.get("/:id", async (request, response) => {
  const availability = await chatAvailability(request.app, [request.conversation]);
  response.json({ ...await publicChat(request.app, request.conversation), availability: availability(request.conversation) });
});

conversationsRouter.get("/:id/participants", async (request, response) => {
  response.json(await request.app.locals.accounts.directory(request.conversation.participantIds));
});

// Draft preview uses exactly the same authorization as sending a reference.
conversationsRouter.post("/:id/reference", validateRequest([referenceBody()], { message: "Invalid reference." }), async (request, response) => {
  const { reference } = request.validated.body;
  if (!reference) throw new HttpError(400, "A reference is required.");
  response.json(await resolveReference(request.app, reference, request.conversation));
});

// The server sets the ID, sender, and time. Other submitted fields are ignored.
conversationsRouter.post("/:id/messages", validateMessage, async (request, response) => {
  const { text, reference } = request.validated.body;
  const card = reference ? await requireReference(request.app, reference, request.conversation) : undefined;
  const message = await addReferencedText(request.app, request.chats, request.conversation, request.currentUserId, text, reference);
  response.status(201).json({ ...message, ...(card ? { reference: card } : {}) });
});

conversationsRouter.post("/:id/offers", validateOffer, async (request, response) => {
  if (!request.conversation.listingId) throw new HttpError(409, "Open a listing conversation to make a rental offer.");
  const { totalPrice, startDate, endDate, reference, sourceRequestId } = request.validated.body;
  const card = reference ? await requireReference(request.app, reference, request.conversation) : undefined;
  if (endDate <= startDate) {
    return response.status(400).json({ error: "startDate and endDate must be YYYY-MM-DD, with endDate after startDate." });
  }
  if (startDate < earliestToday()) {
    return response.status(400).json({ error: "startDate cannot be in the past." });
  }
  // A huge total can round to Infinity, which would make the stored data invalid.
  const total = roundCents(totalPrice);
  if (!Number.isFinite(total)) return response.status(400).json({ error: "Offer total is too large." });

  const bookings = await bookingStore(request.app);
  const offer = await bookings.holdingDates(request.conversation.listingId, async (store) => {
    const listing = await store.findListing(request.conversation.listingId);
    if (listing?.status !== "published") throw new HttpError(409, "This listing is no longer available.");
    if (sourceRequestId !== undefined) await requireSourceRequest(store, request.conversation, sourceRequestId);
    return request.chats.addOffer(request.conversation, request.currentUserId, {
      totalPrice: total, startDate, endDate, ...(sourceRequestId !== undefined ? { sourceRequestId } : {}),
    }, { reference, session: store.session });
  });
  response.status(201).json({ ...offer, ...(card ? { reference: card } : {}) });
});

// Validate the explicit request at both send and accept. Never match by dates:
// the same pair may have several independent requests for the same listing.
async function requireSourceRequest(store, conversation, id) {
  const source = await store.find(id);
  if (!source || source.listingId !== conversation.listingId ||
      !conversation.participantIds.includes(source.ownerId) ||
      !conversation.participantIds.includes(source.borrowerId)) {
    throw new HttpError(400, "This request does not belong to this listing conversation.");
  }
  if (source.status !== "requested") throw new HttpError(409, "This rental request has already changed. Open its booking summary before making another offer.");
  return source;
}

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

// Both students agreed in chat, so the offer becomes a confirmed booking (#211). It
// uses the same fields as POST /api/bookings, with the total from the offer.
// Everything happens in the booking store's holdingDates() step for this listing:
// the offer is re-read, the dates are checked against other bookings, the offer is
// marked accepted with the new booking's ID, and the booking is saved. With MongoDB
// that is one transaction, so either all of it is saved or none of it is, and no
// other booking of this listing can be confirmed in between. The work may run again
// if the transaction is retried, so it only returns a result.
conversationsRouter.post("/:id/offers/:messageId/accept", async (request, response) => {
  const offer = answerableOffer(request, response);
  if (!offer) return;
  if (offer.startDate < earliestToday()) {
    return response.status(409).json({ error: "This offer's dates have already passed." });
  }

  const { conversation, app, chats } = request;
  const bookings = await bookingStore(app);
  const result = await bookings.holdingDates(conversation.listingId, async (store) => {
    const listing = await store.findListing(conversation.listingId);
    if (listing?.status !== "published") return { status: 409, error: "This listing is no longer available." };
    const { session } = store;
    const current = await chats.findOffer(conversation, offer.id, { session });
    if (current?.status !== "pending") return { status: 409, error: `Offer is already ${current?.status ?? "answered"}.` };
    const source = current.sourceRequestId ? await requireSourceRequest(store, conversation, current.sourceRequestId) : null;
    const dates = { startDate: current.startDate, endDate: current.endDate };
    if (await store.hasOverlap({ listingId: listing.id, ...dates })) return { status: 409, error: DATES_TAKEN };

    const id = source?.id ?? await store.newId();
    const accepted = await chats.answerOffer(conversation, offer.id, { status: "accepted", bookingId: id }, { session });
    if (!accepted) return { status: 409, error: "Offer was answered meanwhile. Try again." };
    const fields = {
      id,
      listingId: listing.id,
      ownerId: listing.ownerId,
      borrowerId: conversation.participantIds.find((participant) => participant !== listing.ownerId),
      ...dates,
      status: "confirmed",
      terms: { pricePerDay: listing.price, rentalTerms: listing.rentalTerms, message: "Terms agreed in chat." },
      totalPrice: current.totalPrice,
      createdAt: new Date().toISOString().slice(0, 10),
      extensionRequest: null,
      // Private guard against a second booking for the same offer (#197).
      ...(store.persistent ? { sourceOfferId: offer.id } : {}),
    };
    // Keep the original request ID and its creation date. The offer answer and
    // booking update share one transaction, including concurrent source answers.
    const booking = source
      ? await store.transition(source, "requested", {
        startDate: fields.startDate, endDate: fields.endDate, totalPrice: fields.totalPrice,
        terms: source.terms, status: "confirmed", ...(store.persistent ? { sourceOfferId: offer.id } : {}),
      })
      : await store.create(fields);
    if (!booking) throw new HttpError(409, "This rental request has already changed. Open its booking summary.");
    return { status: 201, offer: accepted, booking };
  });
  if (result.error) return response.status(result.status).json({ error: result.error });
  response.status(201).json({ offer: result.offer, booking: result.booking });
});

conversationsRouter.post("/:id/offers/:messageId/decline", async (request, response) => {
  const offer = answerableOffer(request, response);
  if (!offer) return;
  const bookings = await bookingStore(request.app);
  const declined = await bookings.holdingDates(request.conversation.listingId, (store) =>
    request.chats.answerOffer(request.conversation, offer.id, { status: "declined" }, { session: store.session }));
  if (!declined) return alreadyAnswered(request, response, offer);
  response.json(declined);
});
