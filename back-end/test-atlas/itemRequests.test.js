import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "mocha";
import { loadEnvironment } from "../config.js";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { createIdAllocator, reserveIds } from "../database/allocateId.js";
import { counterSchema } from "../models/counter.js";
import { conversationSchema, messageSchema } from "../models/conversation.js";
import { itemRequestSchema } from "../models/itemRequest.js";
import { listingSchema } from "../models/listing.js";
import { userSchema } from "../models/user.js";
import { createTestApp as createApp, fixtureToken } from "../test/helpers/app.js";
import { mockData } from "../test/fixtures.js";
import { startTestServer } from "../test/helpers/server.js";
import { captureSafeErrors } from "../test/helpers/safeErrorCapture.js";

loadEnvironment({ directory: fileURLToPath(new URL("../", import.meta.url)) });

// Item requests in MongoDB (#212): the real routes against isolated, randomly named
// Atlas collections, including a reconnect to show requests survive a backend restart.
describe("Atlas item request persistence (#212, explicit opt-in)", function () {
  this.timeout(60000);
  const prefix = `test212_${randomUUID().replaceAll("-", "")}`;
  const names = ["users", "listings", "counters", "conversations", "messages", "itemRequests"];
  const created = [];
  // Only Quick Borrow requests and rentals still come from the shared store.
  const data = { ...mockData(), conversations: [], itemRequests: [] };
  let uri;
  let connection;
  let app;
  let server;
  let models;
  const observedErrors = new Map();

  const listing = (id, ownerId, status = "published") => ({
    id, ownerId, title: `Item ${id}`, category: "Study supplies", description: "Test item.",
    price: 5, image: "https://picsum.photos/seed/test/320/240", rentalTerms: "Return clean.", status,
  });
  const details = (changes = {}) => ({
    itemName: "  Rice cooker  ", neededBy: "2099-02-01", neededUntil: "2099-02-03",
    approximateArea: "  Library  ", targetPrice: 12.345, details: "  Small is fine.  ", ...changes,
  });

  async function start() {
    models = {
      User: connection.model("User212", userSchema, `${prefix}_users`),
      Listing: connection.model("Listing212", listingSchema, `${prefix}_listings`),
      Conversation: connection.model("Conversation212", conversationSchema, `${prefix}_conversations`),
      Message: connection.model("Message212", messageSchema, `${prefix}_messages`),
      ItemRequest: connection.model("ItemRequest212", itemRequestSchema, `${prefix}_itemRequests`),
    };
    const Counter = connection.model("Counter212", counterSchema, `${prefix}_counters`);
    await Promise.all([...Object.values(models), Counter].map((model) => model.init()));
    app = createApp({ database: { connection, models, allocateId: createIdAllocator(Counter) }, store: { load: async () => data } });
    captureSafeErrors(app, observedErrors);
    server = await startTestServer(app);
    return Counter;
  }

  before(async () => {
    uri = process.env.TEST_MONGODB_URI;
    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri))) {
      throw new Error("Set TEST_MONGODB_URI to a dedicated Atlas database named dormshare_test or dormshare_test_<suffix>.");
    }
    connection = await connectDatabase({ uri });
    for (const name of names) {
      await connection.createCollection(`${prefix}_${name}`);
      created.push(`${prefix}_${name}`);
    }
    const Counter = await start();
    for (const sequence of ["conversation", "message", "itemRequest"]) await reserveIds(Counter, sequence, 0);
    await models.User.insertMany(["owner-1", "student-2", "student-3"].map((id) => ({
      id, kind: "demo", name: id, displayName: id, campusArea: "", emailVerified: false,
    })));
    // owner-1 and student-3 each have a published listing to respond with; listing 2 is paused.
    await models.Listing.insertMany([listing(1, "owner-1"), listing(2, "owner-1", "paused"), listing(3, "student-3")]);
  });

  after(async () => {
    try {
      await server?.close();
    } finally {
      try {
        if (connection) for (const name of created) await connection.collection(name).drop().catch((error) => {
          if (error.code !== 26) throw new Error("Could not remove an isolated item request test collection.");
        });
      } finally { await connection?.close(); }
    }
  });

  async function as(userId, method, path, body) {
    observedErrors.delete(`${method}:/api${path}`);
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${await fixtureToken(app, userId)}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {
      status: response.status, body: await response.json(),
      ...(response.status >= 500 ? { diagnostic: observedErrors.get(`${method}:/api${path}`) } : {}),
    };
  }

  // Every message a response points at exists, in that response's chat, from that responder.
  async function assertResponsesMatchMessages(id) {
    const stored = await models.ItemRequest.findOne({ id }).lean();
    for (const reply of stored.responses) {
      const messages = await models.Message.find({ id: { $in: reply.messageIds } }).lean();
      assert.equal(messages.length, reply.messageIds.length);
      assert.ok(messages.every((message) =>
        message.conversationId === reply.conversationId && message.senderId === reply.responderId));
    }
    return stored;
  }

  let itemRequest;

  it("creates a request with trimmed text and server-set fields", async () => {
    const { status, body } = await as("student-2", "POST", "/item-requests", { ...details(), id: 99, requesterId: "owner-1", status: "closed" });
    assert.equal(status, 201);
    itemRequest = body;
    assert.deepEqual(
      { ...body, createdAt: undefined },
      { id: body.id, requesterId: "student-2", itemName: "Rice cooker", neededBy: "2099-02-01", neededUntil: "2099-02-03",
        approximateArea: "Library", targetPrice: 12.35, details: "Small is fine.", status: "open", responses: [], createdAt: undefined },
    );
    for (const key of ["_id", "__v", "updatedAt"]) assert.equal(Object.hasOwn(body, key), false);
    assert.equal(await models.ItemRequest.countDocuments(), 1);
  });

  it("refuses invalid requests before writing", async () => {
    const invalid = await as("student-2", "POST", "/item-requests", details({ itemName: " ", neededBy: "2099-02-30", targetPrice: -1 }));
    assert.equal(invalid.status, 400);
    assert.deepEqual(Object.keys(invalid.body.errors).sort(), ["itemName", "neededBy", "targetPrice"]);
    assert.equal((await as("student-2", "POST", "/item-requests", details({ details: "x".repeat(1001) }))).status, 400);
    assert.equal(await models.ItemRequest.countDocuments(), 1);
  });

  it("saves a response's messages, offer and reference together", async () => {
    const { status, body } = await as("owner-1", "POST", `/item-requests/${itemRequest.id}/responses`,
      { listingId: 1, message: " I have one. ", totalPrice: 6 });
    assert.equal(status, 201);
    assert.deepEqual(body.conversation.participantIds, ["owner-1", "student-2"]);
    assert.deepEqual(body.conversation.messages.map((message) => [message.type, message.text ?? message.status]),
      [["text", "I have one."], ["offer", "pending"]]);
    assert.deepEqual(body.conversation.messages.at(-1), {
      ...body.conversation.messages.at(-1), totalPrice: 6, startDate: "2099-02-01", endDate: "2099-02-03",
    });
    assert.deepEqual(body.request.responses, [{
      responderId: "owner-1", conversationId: body.conversation.id, messageIds: body.conversation.messages.map((message) => message.id),
    }]);

    // A second response in the same chat adds to the earlier one.
    const again = await as("owner-1", "POST", `/item-requests/${itemRequest.id}/responses`, { listingId: 1, message: "Still free." });
    assert.equal(again.status, 201);
    assert.equal(again.body.request.responses.length, 1);
    assert.equal(again.body.request.responses[0].messageIds.length, 3);
    await assertResponsesMatchMessages(itemRequest.id);
  });

  it("keeps responses private to the requester and each responder", async () => {
    assert.equal((await as("student-3", "POST", `/item-requests/${itemRequest.id}/responses`, { listingId: 3, message: "Mine too." })).status, 201);
    const requester = await as("student-2", "GET", `/item-requests/${itemRequest.id}`);
    assert.deepEqual(requester.body.responses.map((reply) => reply.responderId).sort(), ["owner-1", "student-3"]);
    const responder = await as("student-3", "GET", `/item-requests/${itemRequest.id}`);
    assert.deepEqual(responder.body.responses.map((reply) => reply.responderId), ["student-3"]);
    const board = await as("student-3", "GET", "/item-requests");
    assert.deepEqual(board.body.find((item) => item.id === itemRequest.id).responses.map((reply) => reply.responderId), ["student-3"]);
  });

  it("keeps the response rules", async () => {
    const path = `/item-requests/${itemRequest.id}/responses`;
    assert.equal((await as("student-2", "POST", path, { listingId: 1, message: "Hi" })).status, 403);
    assert.equal((await as("owner-1", "POST", path, { listingId: 2, message: "Hi" })).status, 400);
    assert.equal((await as("owner-1", "POST", path, { listingId: 3, message: "Hi" })).status, 400);
    assert.equal((await as("owner-1", "POST", path, { listingId: 1, message: "x".repeat(1001) })).status, 400);
    assert.equal((await as("owner-1", "GET", "/item-requests/999999")).status, 404);
    assert.equal((await as("owner-1", "GET", "/item-requests/abc")).status, 404);
    await assertResponsesMatchMessages(itemRequest.id);
  });

  it("shows stored requests on the requests board and in the bootstrap", async () => {
    const board = await as("owner-1", "GET", "/requests-board?type=item");
    assert.ok(board.body.some((item) => item.id === itemRequest.id && item.type === "item"));
    const mine = await as("student-2", "GET", "/requests-board?type=mine");
    assert.ok(mine.body.some((item) => item.id === itemRequest.id));
    const bootstrap = await as("student-2", "GET", "/mock-data");
    assert.ok(bootstrap.body.itemRequests.some((item) => item.id === itemRequest.id));
  });

  it("keeps requests and responses after reconnecting, like a backend restart", async () => {
    const before = (await as("student-2", "GET", `/item-requests/${itemRequest.id}`)).body;
    await server.close();
    await connection.close();
    connection = await connectDatabase({ uri });
    await start();
    const after = await as("student-2", "GET", `/item-requests/${itemRequest.id}`);
    assert.equal(after.status, 200);
    assert.deepEqual(after.body, before);
    // New IDs continue after the stored ones.
    const next = await as("student-2", "POST", "/item-requests", details());
    assert.ok(next.body.id > itemRequest.id);
  });

  it("lets only one of two simultaneous closes win, requester only", async () => {
    const { body: second } = await as("student-2", "POST", "/item-requests", details({ itemName: "Kettle" }));
    assert.equal((await as("owner-1", "PATCH", `/item-requests/${second.id}/close`)).status, 403);
    const results = await Promise.all([
      as("student-2", "PATCH", `/item-requests/${second.id}/close`),
      as("student-2", "PATCH", `/item-requests/${second.id}/close`),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
    assert.equal((await models.ItemRequest.findOne({ id: second.id })).status, "closed");
    assert.equal((await as("owner-1", "GET", "/item-requests")).body.some((item) => item.id === second.id), false);
    assert.equal((await as("owner-1", "POST", `/item-requests/${second.id}/responses`, { listingId: 1, message: "Hi" })).status, 409);
  });

  it("never saves response messages for a request closed at the same moment", async () => {
    const { body: third } = await as("student-2", "POST", "/item-requests", details({ itemName: "Fan" }));
    const messagesBefore = await models.Message.countDocuments();
    const [reply, close] = await Promise.all([
      as("owner-1", "POST", `/item-requests/${third.id}/responses`, { listingId: 1, message: "Here!", totalPrice: 4 }),
      as("student-2", "PATCH", `/item-requests/${third.id}/close`),
    ]);
    assert.equal(close.status, 200);
    const stored = await assertResponsesMatchMessages(third.id);
    if (reply.status === 201) {
      assert.equal(stored.responses.length, 1);
      assert.equal(await models.Message.countDocuments(), messagesBefore + 2);
    } else {
      assert.equal(reply.status, 409, `Unexpected response/close race result: ${JSON.stringify(reply)}`);
      assert.equal(stored.responses.length, 0);
      assert.equal(await models.Message.countDocuments(), messagesBefore, "a refused response leaves no messages behind");
    }
  });
  it("rolls back response messages when close commits before the response's first request write", async () => {
    const { body: request } = await as("student-2", "POST", "/item-requests", details({ itemName: "Forced close race" }));
    const before = await models.Message.countDocuments();
    const Model = models.ItemRequest;
    const update = Model.updateOne;
    let closed = false;
    // Messages are already in the response transaction when it first writes
    // ItemRequest. Commit a separate close here to force the conflict/retry path
    // instead of depending on network scheduling to exercise it.
    Model.updateOne = function (filter, changes, options) {
      if (filter.id !== request.id || !options?.session || closed) return update.call(this, filter, changes, options);
      closed = true;
      return (async () => {
        const result = await as("student-2", "PATCH", `/item-requests/${request.id}/close`);
        assert.equal(result.status, 200);
        return update.call(this, filter, changes, options);
      })();
    };
    try {
      const reply = await as("owner-1", "POST", `/item-requests/${request.id}/responses`, { listingId: 1, message: "Here!", totalPrice: 4 });
      assert.equal(closed, true);
      assert.equal(reply.status, 409, `Unexpected forced-close result: ${JSON.stringify(reply)}`);
      assert.equal(await models.Message.countDocuments(), before, "all attempted messages must roll back");
      const stored = await assertResponsesMatchMessages(request.id);
      assert.equal(stored.status, "closed");
      assert.deepEqual(stored.responses, []);
    } finally { Model.updateOne = update; }
  });

  it("records direct item-reference replies atomically, including a simultaneous close (#253)", async () => {
    const { body: request } = await as("student-2", "POST", "/item-requests", details({ itemName: "Direct request" }));
    const reference = { type: "item", id: request.id };
    const { status, body: chat } = await as("owner-1", "POST", "/conversations", { participantId: "student-2", reference });
    assert.equal(status, 201);
    assert.equal(chat.listingId, null);
    assert.deepEqual(chat.messages, []);
    const sent = await as("owner-1", "POST", `/conversations/${chat.id}/messages`, { text: "I can help", reference });
    assert.equal(sent.status, 201);
    const stored = await assertResponsesMatchMessages(request.id);
    assert.deepEqual(stored.responses[0].messageIds, [sent.body.id]);
    const before = await models.Message.countDocuments();
    const [reply, close] = await Promise.all([
      as("owner-1", "POST", `/conversations/${chat.id}/messages`, { text: "One more", reference }),
      as("student-2", "PATCH", `/item-requests/${request.id}/close`),
    ]);
    assert.equal(close.status, 200);
    const after = await assertResponsesMatchMessages(request.id);
    if (reply.status === 201) {
      assert.equal(after.responses[0].messageIds.length, 2);
      assert.equal(await models.Message.countDocuments(), before + 1);
    } else {
      assert.equal(reply.status, 409, `Unexpected direct-response/close race result: ${JSON.stringify(reply)}`);
      assert.equal(after.responses[0].messageIds.length, 1);
      assert.equal(await models.Message.countDocuments(), before);
    }
    const history = await as("student-2", "GET", `/conversations/${chat.id}`);
    assert.deepEqual(history.body.messages[0].reference, { ...reference, available: false });
    assert.equal(history.body.messages[0].text, "I can help");
  });
});
