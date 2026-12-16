// Item request storage shared by the item request routes (#105, #212), the requests
// board (#114) and the bootstrap. When the database registers the ItemRequest model,
// requests are stored in MongoDB; otherwise (fixture tests) they stay in the shared
// mock data store. Both versions return requests in the same API shape.

// Open item requests, newest first. The board and the item request routes share this
// definition of "open".
export const getOpenItemRequests = (data) =>
  data.itemRequests
    .filter((request) => request.status === "open")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

// Only the requester sees every response. Other students see just their own, so
// they can't tell who else replied. Returns a copy; the stored request is unchanged.
export const itemRequestForViewer = (request, userId) =>
  String(request.requesterId) === String(userId)
    ? request
    : { ...request, responses: request.responses.filter((item) => String(item.responderId) === String(userId)) };

// ---- Mock data store ----

function mockItemRequests(store) {
  const load = () => store.load();
  return {
    persistent: false,
    open: async () => getOpenItemRequests(await load()),
    all: async () => (await load()).itemRequests,
    // Chats among these that answered a request which is now closed (inbox marks).
    closedResponseChats: async (conversationIds) => {
      const wanted = new Set(conversationIds.map(String));
      return new Set((await load()).itemRequests.filter((item) => item.status === "closed")
        .flatMap((item) => item.responses.map((reply) => String(reply.conversationId)))
        .filter((id) => wanted.has(id)));
    },
    // The user's own requests and the ones they responded to (the bootstrap, #219).
    visibleTo: async (userId) => (await load()).itemRequests.filter((item) =>
      String(item.requesterId) === String(userId) ||
      item.responses.some((reply) => String(reply.responderId) === String(userId))),
    async find(id) {
      return (await load()).itemRequests.find((item) => String(item.id) === String(id)) ?? null;
    },
    async create(fields) {
      const data = await load();
      const itemRequest = { id: Math.max(0, ...data.itemRequests.map((item) => item.id)) + 1, ...fields };
      data.itemRequests.push(itemRequest);
      return itemRequest;
    },
    // No transactions in memory: run the work directly.
    transaction: (work) => work(undefined),
    // Records the messages a responder sent. Returns false if the request is closed.
    async addResponse(itemRequest, { responderId, conversationId, messageIds }) {
      if (itemRequest.status !== "open") return false;
      const previous = itemRequest.responses.find((item) =>
        item.conversationId === conversationId && item.responderId === responderId);
      if (previous) previous.messageIds.push(...messageIds);
      else itemRequest.responses.push({ responderId, conversationId, messageIds });
      return true;
    },
    // Returns the closed request, or null if it was already closed.
    async close(itemRequest) {
      if (itemRequest.status !== "open") return null;
      itemRequest.status = "closed";
      return itemRequest;
    },
  };
}

// ---- MongoDB ----

// Only the public fields leave the database, never _id, __v or updatedAt.
const publicRequest = ({ _id, __v, updatedAt, ...itemRequest }) => itemRequest;

function databaseItemRequests({ connection, models, allocateId }) {
  const { ItemRequest } = models;
  return {
    persistent: true,
    async open() {
      return (await ItemRequest.find({ status: "open" }).sort({ createdAt: -1, id: -1 }).lean()).map(publicRequest);
    },
    async all() {
      return (await ItemRequest.find({}).sort({ id: 1 }).lean()).map(publicRequest);
    },
    async closedResponseChats(conversationIds) {
      if (!conversationIds.length) return new Set();
      const closed = await ItemRequest.find(
        { status: "closed", "responses.conversationId": { $in: conversationIds } },
        { _id: 0, "responses.conversationId": 1 },
      ).lean();
      const wanted = new Set(conversationIds.map(String));
      return new Set(closed.flatMap((item) => item.responses.map((reply) => String(reply.conversationId)))
        .filter((id) => wanted.has(id)));
    },
    async visibleTo(userId) {
      const filter = { $or: [{ requesterId: userId }, { "responses.responderId": userId }] };
      return (await ItemRequest.find(filter).sort({ id: 1 }).lean()).map(publicRequest);
    },
    async find(id) {
      const itemRequest = await ItemRequest.findOne({ id }).lean();
      return itemRequest ? publicRequest(itemRequest) : null;
    },
    async create(fields) {
      const itemRequest = await ItemRequest.create({ id: await allocateId("itemRequest"), ...fields });
      return itemRequest.toJSON();
    },
    // Runs the work in one Atlas transaction and returns its result. The work may run
    // again if the transaction is retried, so it must not change anything outside it.
    async transaction(work) {
      let result;
      await connection.transaction(async (session) => { result = await work(session); });
      return result;
    },
    // Conditional updates: nothing is recorded once the request is closed, even if it
    // was closed after the route loaded it.
    async addResponse(itemRequest, { responderId, conversationId, messageIds }, { session } = {}) {
      const options = { session, runValidators: true };
      const earlier = await ItemRequest.updateOne(
        { id: itemRequest.id, status: "open", responses: { $elemMatch: { conversationId, responderId } } },
        { $push: { "responses.$.messageIds": { $each: messageIds } } },
        options,
      );
      if (earlier.matchedCount === 1) return true;
      const added = await ItemRequest.updateOne(
        { id: itemRequest.id, status: "open", responses: { $not: { $elemMatch: { conversationId, responderId } } } },
        { $push: { responses: { responderId, conversationId, messageIds } } },
        options,
      );
      return added.matchedCount === 1;
    },
    async close(itemRequest) {
      const closed = await ItemRequest.findOneAndUpdate(
        { id: itemRequest.id, status: "open" },
        { $set: { status: "closed" } },
        { returnDocument: "after", runValidators: true },
      ).lean();
      return closed ? publicRequest(closed) : null;
    },
  };
}

// The item request store for this app: MongoDB when the ItemRequest model is registered.
export function itemRequestStore(app) {
  const { database, mockDataStore } = app.locals;
  return database?.models?.ItemRequest ? databaseItemRequests(database) : mockItemRequests(mockDataStore);
}
