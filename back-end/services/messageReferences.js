// Store source identity only. Resolve cards on every read so a closed/deleted or
// unpublished source cannot leak old titles, images or links through chat history.
import { HttpError } from "../errors.js";
import { body } from "express-validator";
import { isPositiveId } from "../middleware/validateRequest.js";
import { itemRequestStore } from "./itemRequests.js";
import { isUploadedPhotoUrl } from "./listingPhotos.js";

export const validReference = (value) => value != null && typeof value === "object" && !Array.isArray(value) &&
  ["listing", "quick", "item"].includes(value.type) && isPositiveId(value.id) &&
  Object.keys(value).every((key) => ["type", "id"].includes(key));

export const referenceBody = () => body("reference").optional().custom(validReference)
  .withMessage("Use a listing, quick or item reference with a positive integer id.");

async function sourceRecord(app, reference) {
  const [model, source] = {
    listing: ["Listing", "listings"], quick: ["QuickBorrowRequest", "quickBorrowRequests"], item: ["ItemRequest", "itemRequests"],
  }[reference.type];
  const Model = app.locals.database?.models?.[model];
  if (Model) return Model.findOne({ id: reference.id }).lean();
  return (await app.locals.mockDataStore.load())[source].find((record) => record.id === reference.id);
}

export async function resolveReference(app, reference, conversation) {
  const identity = { type: reference.type, id: reference.id };
  const source = await sourceRecord(app, reference);
  const owner = reference.type === "listing" ? source?.ownerId : source?.requesterId;
  const available = source && conversation.participantIds.includes(owner) &&
    (reference.type === "listing" ? source.status === "published" : (source.status ?? "open") === "open");
  if (!available) return { ...identity, available: false };
  const href = reference.type === "listing" ? `/browse/${reference.id}` : reference.type === "item"
    ? `/requests?request=${reference.id}` : `/requests-board?focus=quick-${reference.id}#quick-${reference.id}`;
  return {
    ...identity, available: true, title: reference.type === "listing" ? source.title : source.itemName, href,
    ...(reference.type === "listing" && (/^(https?:\/\/|\/listing-images\/)/.test(source.image ?? "") || isUploadedPhotoUrl(source.image)) ? { image: source.image } : {}),
  };
}

export async function requireReference(app, reference, conversation) {
  const card = await resolveReference(app, reference, conversation);
  if (!card.available) throw new HttpError(409, "This reference is no longer available for this conversation.");
  return card;
}

// A message explicitly sent about an item request is also a response on its
// board card. Keep the two writes atomic, like the existing response/offer form.
// Removing the reference produces an ordinary chat reply with no request link.
export async function addReferencedText(app, chats, conversation, senderId, text, reference) {
  if (reference?.type !== "item") return chats.addText(conversation, senderId, text, { reference });
  const requests = itemRequestStore(app);
  const item = await requests.find(reference.id);
  if (!item || item.status !== "open") throw new HttpError(409, "This request is closed or unavailable.");
  if (item.requesterId === senderId) return chats.addText(conversation, senderId, text, { reference });
  let message;
  await requests.transaction(async (session) => {
    message = await chats.addText(conversation, senderId, text, { session, reference });
    const recorded = await requests.addResponse(item, {
      responderId: senderId, conversationId: conversation.id, messageIds: [message.id],
    }, { session });
    if (!recorded) throw new HttpError(409, "This request is closed.");
  });
  return message;
}

export async function publicChat(app, conversation) {
  const cards = new Map();
  const cardFor = (reference) => {
    const key = `${reference.type}:${reference.id}`;
    if (!cards.has(key)) cards.set(key, resolveReference(app, reference, conversation));
    return cards.get(key);
  };
  return {
    ...conversation,
    messages: await Promise.all(conversation.messages.map(async (message) => ({
      ...message,
      ...(message.reference ? { reference: await cardFor(message.reference) } : {}),
    }))),
  };
}
