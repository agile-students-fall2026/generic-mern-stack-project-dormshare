// Item request routes (#105). Requests are stored in MongoDB when the database is
// connected (#212), otherwise in the shared mock data store; see services/itemRequests.js.
// Responding opens or continues a chat with the requester through the chat service
// (#210), in the same transaction that records the response.
import { publicChat } from "../services/messageReferences.js";
import { Router } from "express";
import { body } from "express-validator";
import { earliestToday } from "./bookings.js";
import { HttpError } from "../errors.js";
import { bodyId, isCalendarDate, validateRequest } from "../middleware/validateRequest.js";
import { ITEM_REQUEST_LIMITS as LIMITS } from "../models/itemRequest.js";
import { chatStore, findListing, MAX_MESSAGE_LENGTH, roundCents } from "../services/conversations.js";
import { itemRequestForViewer as forViewer, itemRequestStore } from "../services/itemRequests.js";

export const itemRequestsRouter = Router();

const sameId = (a, b) => String(a) === String(b);
const fail = (response, status, error) => response.status(status).json({ error });
const isIdParam = (value) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));

itemRequestsRouter.use((request, _response, next) => {
  request.itemRequests = itemRequestStore(request.app);
  next();
});

// Load the request named in the URL, or answer 404. Malformed IDs can't exist.
itemRequestsRouter.param("id", async (request, response, next, id) => {
  request.itemRequest = isIdParam(id) ? await request.itemRequests.find(Number(id)) : null;
  if (!request.itemRequest) return fail(response, 404, "Item request not found.");
  next();
});

// ---- Validation (shared #200 express-validator middleware) ----
// Per-field messages match the create form, so the frontend can show each one by its field.

const requiredText = (field, message, max) => body(field)
  .isString().withMessage(message).bail()
  .trim().notEmpty().withMessage(message).bail()
  .isLength({ max }).withMessage(`Keep it under ${max} characters.`);

const isValidStart = (value) => isCalendarDate(value) && value >= earliestToday();

const validateCreate = validateRequest([
  requiredText("itemName", "Say what you need.", LIMITS.itemName),
  body("neededBy").custom(isCalendarDate).withMessage("Pick the date you need it from.").bail()
    .custom((value) => value >= earliestToday()).withMessage("This date cannot be in the past."),
  // The end date is only compared with a valid start date, like the create form.
  body("neededUntil").custom(isCalendarDate).withMessage("Pick the date you need it until.").bail()
    .custom((value, { req }) => !isValidStart(req.body?.neededBy) || value > req.body.neededBy)
    .withMessage("Must be after the start date."),
  requiredText("approximateArea", "Add an approximate area.", LIMITS.approximateArea),
  body("targetPrice").optional({ values: "null" })
    .custom((value) => Number.isFinite(value) && value >= 0 && Number.isFinite(roundCents(value)))
    .withMessage("Enter $0 or more, or leave it blank."),
  body("details").optional().isString().withMessage("Details must be text.").bail()
    .trim().isLength({ max: LIMITS.details }).withMessage(`Keep it under ${LIMITS.details} characters.`),
], { message: "Invalid item request." });

const validateResponse = validateRequest([
  body("includeReference").optional().custom((value) => typeof value === "boolean").withMessage("includeReference must be a boolean."),
  bodyId("listingId").withMessage("A positive integer listingId is required."),
  body("message").optional().isString().withMessage("message must be text.").bail()
    .trim().isLength({ max: MAX_MESSAGE_LENGTH })
    .withMessage(`message must be ${MAX_MESSAGE_LENGTH} characters or fewer.`),
  body("totalPrice").optional().custom((value) => Number.isFinite(value) && value >= 0)
    .withMessage("totalPrice must be a number of 0 or more."),
], { message: "Invalid response." });

// ---- Routes ----

// Open requests for the board, newest first. Shares the board's definition of "open".
itemRequestsRouter.get("/", async (request, response) => {
  const open = await request.itemRequests.open();
  response.json(open.map((item) => forViewer(item, request.currentUserId)));
});

itemRequestsRouter.get("/:id", (request, response) => {
  response.json(forViewer(request.itemRequest, request.currentUserId));
});

// The server sets the ID, requester, status, responses, and time.
itemRequestsRouter.post("/", validateCreate, async (request, response) => {
  const { itemName, neededBy, neededUntil, approximateArea, targetPrice, details } = request.validated.body;
  const itemRequest = await request.itemRequests.create({
    requesterId: request.currentUserId,
    itemName,
    neededBy,
    neededUntil,
    approximateArea,
    targetPrice: targetPrice == null ? null : roundCents(targetPrice),
    details: details ?? "",
    status: "open",
    responses: [],
    createdAt: new Date().toISOString(),
  });
  response.status(201).json(itemRequest);
});

// You can't respond to your own request or a closed one. Checked before the body,
// so these answers don't depend on what was sent.
function canRespond(request, response, next) {
  const { itemRequest, currentUserId } = request;
  if (sameId(itemRequest.requesterId, currentUserId)) {
    return fail(response, 403, "You cannot respond to your own request.");
  }
  if (itemRequest.status !== "open") return fail(response, 409, "This request is closed.");
  next();
}

// A response opens (or continues) a chat with the requester about one of the
// responder's published listings: a message, an offer for the requested dates, or both.
// The response keeps the IDs of the messages it sent, so the requester's summary
// ignores older messages in the same chat.
itemRequestsRouter.post("/:id/responses", canRespond, validateResponse, async (request, response) => {
  const { itemRequest, currentUserId, app } = request;
  const { listingId, message = "", totalPrice, includeReference = true } = request.validated.body;
  const reference = includeReference ? { type: "item", id: itemRequest.id } : undefined;
  const total = totalPrice === undefined ? undefined : roundCents(totalPrice);
  if (total !== undefined && !Number.isFinite(total)) return fail(response, 400, "Offer total is too large.");
  if (!message && total === undefined) return fail(response, 400, "Send a message, an offer, or both.");

  const listing = await findListing(app, listingId);
  if (!listing || !sameId(listing.ownerId, currentUserId) || listing.status !== "published") {
    return fail(response, 400, "Choose one of your published listings.");
  }
  if (total !== undefined && itemRequest.neededBy < earliestToday()) {
    return fail(response, 409, "This request's dates have already passed.");
  }

  // The requester must still have an account. Check it before writing anything,
  // like starting a chat directly (#210).
  if (!(await app.locals.accounts.findById(itemRequest.requesterId))) {
    return fail(response, 404, "Student not found.");
  }

  // Reusing or opening the chat is safe to do first: it is the same chat either way.
  const chats = chatStore(app);
  const pair = [currentUserId, itemRequest.requesterId];
  const conversation = await chats.findBetween(listing.id, pair) ??
    (await chats.create({ listingId: listing.id, participantIds: pair })).conversation;

  // The messages and the response are saved together, so a failure (or the request
  // being closed meanwhile) can't leave messages the request doesn't know about.
  await request.itemRequests.transaction(async (session) => {
    const messageIds = [];
    if (message) messageIds.push((await chats.addText(conversation, currentUserId, message, { session, reference })).id);
    if (total !== undefined) {
      messageIds.push((await chats.addOffer(conversation, currentUserId, {
        totalPrice: total, startDate: itemRequest.neededBy, endDate: itemRequest.neededUntil,
      }, { session, reference })).id);
    }
    const recorded = await request.itemRequests.addResponse(itemRequest, {
      responderId: currentUserId, conversationId: conversation.id, messageIds,
    }, { session });
    if (!recorded) throw new HttpError(409, "This request is closed.");
  });

  const [updated, chat] = await Promise.all([
    request.itemRequests.find(itemRequest.id), chats.find(conversation.id),
  ]);
  response.status(201).json({ request: forViewer(updated, currentUserId), conversation: await publicChat(app, chat) });
});

// Only the requester can close a request, and only once (even with two clicks at once).
itemRequestsRouter.patch("/:id/close", async (request, response) => {
  const { itemRequest } = request;
  if (!sameId(itemRequest.requesterId, request.currentUserId)) {
    return fail(response, 403, "Only the requester can close this request.");
  }
  const closed = await request.itemRequests.close(itemRequest);
  if (!closed) return fail(response, 409, "This request is already closed.");
  response.json(closed);
});
