// Chat storage shared by the conversation routes (#102, #210), item request responses
// (#105) and the pages that list chats (bootstrap, notifications, reports). When the
// database registers the Conversation and Message models, chats are stored in MongoDB;
// otherwise (fixture tests) they stay in the shared mock data store. Both versions
// return conversations in the same API shape: { id, listingId, participantIds, messages }.
import { participantKey } from "../models/conversation.js";

export const roundCents = (amount) => Math.round(amount * 100) / 100;
// Longest message text, matching item request messages (#105).
export const MAX_MESSAGE_LENGTH = 1000;

const now = () => new Date().toISOString();
const samePair = (ids, pair) => ids.length === 2 && pair.every((id) => ids.includes(id));

// create() returns { conversation, created }: created is false when the same two
// students started this chat at the same moment and the existing one is reused.
// addText() and addOffer() take an optional { session } so a caller can include them
// in its own transaction (item request responses, #212). With a session, the caller
// reloads the conversation afterwards instead of relying on the in-memory copy.

// ---- Mock data store ----

// Message IDs are unique across all conversations, matching the frontend.
export const nextMessageId = (conversations) =>
  Math.max(0, ...conversations.flatMap((conversation) => conversation.messages.map((message) => message.id))) + 1;

function mockChats(store) {
  const load = () => store.load();
  return {
    persistent: false,
    async forUser(userId) {
      const data = await load();
      return data.conversations.filter((conversation) => conversation.participantIds.includes(userId));
    },
    async countFor(userId) {
      return (await this.forUser(userId)).length;
    },
    async find(id) {
      const data = await load();
      return data.conversations.find((conversation) => String(conversation.id) === String(id)) ?? null;
    },
    async findBetween(listingId, pair) {
      const data = await load();
      return data.conversations.find((conversation) =>
        (conversation.listingId ?? null) === listingId && samePair(conversation.participantIds, pair)) ?? null;
    },
    async create({ listingId = null, participantIds }) {
      const data = await load();
      const existing = data.conversations.find((item) => (item.listingId ?? null) === listingId && samePair(item.participantIds, participantIds));
      if (existing) return { conversation: existing, created: false };
      const conversation = {
        id: Math.max(0, ...data.conversations.map((item) => item.id)) + 1,
        listingId,
        participantIds,
        messages: [],
      };
      data.conversations.push(conversation);
      return { conversation, created: true };
    },
    async addText(conversation, senderId, text, { reference } = {}) {
      const data = await load();
      const message = { id: nextMessageId(data.conversations), senderId, type: "text", text, sentAt: now(), ...(reference ? { reference } : {}) };
      conversation.messages.push(message);
      return message;
    },
    // A new offer replaces any offer that is still waiting for an answer.
    async addOffer(conversation, senderId, { totalPrice, startDate, endDate, sourceRequestId }, { reference } = {}) {
      const data = await load();
      for (const message of conversation.messages) {
        if (message.type === "offer" && message.status === "pending") message.status = "countered";
      }
      const offer = {
        id: nextMessageId(data.conversations), senderId, type: "offer",
        totalPrice, startDate, endDate, ...(sourceRequestId ? { sourceRequestId } : {}), status: "pending", sentAt: now(), ...(reference ? { reference } : {}),
      };
      conversation.messages.push(offer);
      return offer;
    },
    // Changes a pending offer. Returns null if it was already answered.
    async findOffer(conversation, offerId) {
      const current = await this.find(conversation.id);
      return current?.messages.find((message) => message.id === offerId && message.type === "offer") ?? null;
    },
    async answerOffer(conversation, offerId, changes) {
      const offer = conversation.messages.find((message) => message.id === offerId && message.type === "offer");
      if (offer?.status !== "pending") return null;
      return Object.assign(offer, changes);
    },
  };
}

// ---- MongoDB ----

// Only the public fields leave the database, never _id, __v or participantKey.
const publicMessage = ({ _id, __v, conversationId, ...message }) => message;

function databaseChats({ connection, models, allocateId }) {
  const { Conversation, Message } = models;

  // Adds each conversation's messages, ordered by message ID.
  async function withMessages(conversations) {
    if (conversations.length === 0) return [];
    const messages = await Message.find({ conversationId: { $in: conversations.map((item) => item.id) } })
      .sort({ id: 1 }).lean();
    return conversations.map(({ id, listingId, participantIds }) => ({
      id, listingId, participantIds,
      messages: messages.filter((message) => message.conversationId === id).map(publicMessage),
    }));
  }

  const one = async (filter) => {
    const conversation = await Conversation.findOne(filter).lean();
    return conversation ? (await withMessages([conversation]))[0] : null;
  };
  // Keeps the inbox index ({ participantIds, updatedAt }) in step with new messages.
  const touch = (conversation, session) =>
    Conversation.updateOne({ id: conversation.id }, { $set: { updatedAt: new Date() } }, { session });

  async function addMessage(conversation, fields, session) {
    const [message] = await Message.create([{
      id: await allocateId("message", { session }), conversationId: conversation.id, sentAt: now(), ...fields,
    }], { session });
    await touch(conversation, session);
    const created = publicMessage(message.toObject());
    // A transaction can retry, so only update the local copy outside one.
    if (!session) conversation.messages.push(created);
    return created;
  }

  return {
    persistent: true,
    async forUser(userId) {
      return withMessages(await Conversation.find({ participantIds: userId }).sort({ updatedAt: -1 }).lean());
    },
    countFor: (userId) => Conversation.countDocuments({ participantIds: userId }),
    find: (id) => one({ id }),
    findBetween: (listingId, pair) => one({ listingId, participantKey: participantKey(pair) }),
    async create({ listingId = null, participantIds }) {
      try {
        const conversation = await Conversation.create({ id: await allocateId("conversation"), listingId, participantIds });
        return {
          conversation: { id: conversation.id, listingId, participantIds: [...conversation.participantIds], messages: [] },
          created: true,
        };
      } catch (error) {
        if (error.code !== 11000) throw error;
        const existing = await one({ listingId, participantKey: participantKey(participantIds) });
        if (!existing) throw error;
        return { conversation: existing, created: false };
      }
    },
    addText: (conversation, senderId, text, { session, reference } = {}) =>
      addMessage(conversation, { senderId, type: "text", text, ...(reference ? { reference } : {}) }, session),
    // Countering the pending offer and adding the new one happen in one transaction,
    // so a failure can't leave the chat with no pending offer. Updating the
    // conversation first makes two offers sent at the same moment conflict, and the
    // retried one then counters the other, so only one offer stays pending.
    async addOffer(conversation, senderId, { totalPrice, startDate, endDate, sourceRequestId }, { session: callerSession, reference } = {}) {
      const send = async (session) => {
        await Conversation.updateOne({ id: conversation.id }, { $set: { updatedAt: new Date() } }, { session });
        await Message.updateMany(
          { conversationId: conversation.id, type: "offer", status: "pending" },
          { $set: { status: "countered" } },
          { session, runValidators: true },
        );
        const [created] = await Message.create([{
          id: await allocateId("message", { session }), conversationId: conversation.id, senderId,
          type: "offer", totalPrice, startDate, endDate, ...(sourceRequestId ? { sourceRequestId } : {}), status: "pending", sentAt: now(), ...(reference ? { reference } : {}),
        }], { session });
        return publicMessage(created.toObject());
      };
      if (callerSession) return send(callerSession);
      let offer;
      await connection.transaction(async (session) => { offer = await send(session); });
      for (const message of conversation.messages) {
        if (message.type === "offer" && message.status === "pending") message.status = "countered";
      }
      conversation.messages.push(offer);
      return offer;
    },
    // Conditional update: only one answer to a pending offer can win (double click, two tabs).
    // Reads the offer as stored now, inside the caller's transaction if given.
    async findOffer(conversation, offerId, { session } = {}) {
      const offer = await Message.findOne({ id: offerId, conversationId: conversation.id, type: "offer" }, null, { session }).lean();
      return offer ? publicMessage(offer) : null;
    },
    // Conditional on the offer still being pending. Takes an optional { session } so
    // accepting can save the answer and the booking together (#211).
    async answerOffer(conversation, offerId, changes, { session } = {}) {
      const offer = await Message.findOneAndUpdate(
        { id: offerId, conversationId: conversation.id, type: "offer", status: "pending" },
        { $set: changes },
        { returnDocument: "after", runValidators: true, session },
      ).lean();
      if (!offer) return null;
      await touch(conversation, session);
      return publicMessage(offer);
    },
  };
}

// The chat store for this app: MongoDB when its chat models are registered.
export function chatStore(app) {
  const { database, mockDataStore } = app.locals;
  return database?.models?.Conversation && database.models.Message
    ? databaseChats(database)
    : mockChats(mockDataStore);
}

// Listings and bookings move to MongoDB in their own tasks (#205, #207). Read each
// from its model once registered, otherwise from the shared store.
export async function findListing(app, id) {
  const Listing = app.locals.database?.models?.Listing;
  if (Listing) return Listing.findOne({ id }).lean();
  const data = await app.locals.mockDataStore.load();
  return data.listings.find((listing) => listing.id === id) ?? null;
}

// Current status of each listing, read fresh for the inbox.
export async function listingStatuses(app, ids) {
  if (!ids.length) return new Map();
  const Listing = app.locals.database?.models?.Listing;
  const found = Listing
    ? await Listing.find({ id: { $in: ids } }, { _id: 0, id: 1, status: 1 }).lean()
    : (await app.locals.mockDataStore.load()).listings.filter((listing) => ids.includes(listing.id));
  return new Map(found.map((listing) => [listing.id, listing.status]));
}

export async function haveBooking(app, listingId, pair) {
  const Booking = app.locals.database?.models?.Booking;
  if (Booking) {
    return Boolean(await Booking.exists({
      listingId, $or: [
        { ownerId: pair[0], borrowerId: pair[1] },
        { ownerId: pair[1], borrowerId: pair[0] },
      ],
    }));
  }
  const data = await app.locals.mockDataStore.load();
  return data.rentals.some((rental) =>
    rental.listingId === listingId && samePair([rental.ownerId, rental.borrowerId], pair));
}
