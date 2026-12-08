import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "mocha";
import { loadEnvironment } from "../config.js";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { createIdAllocator, reserveIds } from "../database/allocateId.js";
import { counterSchema } from "../models/counter.js";
import { conversationSchema, messageSchema } from "../models/conversation.js";
import { quickBorrowRequestSchema } from "../models/quickBorrowRequest.js";
import { listingSchema } from "../models/listing.js";
import { userSchema } from "../models/user.js";
import { createTestApp as createApp, fixtureToken } from "../test/helpers/app.js";
import { mockData } from "../test/fixtures.js";
import { startTestServer } from "../test/helpers/server.js";

loadEnvironment({ directory: fileURLToPath(new URL("../", import.meta.url)) });

// Chats in MongoDB (#210): the real routes against isolated, randomly named Atlas
// collections, including a reconnect to show chats survive a backend restart.
describe("Atlas conversation persistence (#210, explicit opt-in)", function () {
  this.timeout(60000);
  const prefix = `test210_${randomUUID().replaceAll("-", "")}`;
  const names = ["users", "listings", "counters", "conversations", "messages", "quickBorrowRequests"];
  const created = [];
  // Only the rental and item request data still comes from the shared store.
  const data = { ...mockData(), conversations: [] };
  let uri;
  let connection;
  let app;
  let server;
  let models;

  const listing = (id, ownerId, status = "published") => ({
    id, ownerId, title: `Item ${id}`, category: "Study supplies", description: "Test item.",
    price: 5, image: "https://picsum.photos/seed/test/320/240", rentalTerms: "Return clean.", status,
  });

  async function start() {
    models = {
      QuickBorrowRequest: connection.model("Quick253", quickBorrowRequestSchema, `${prefix}_quickBorrowRequests`),
      User: connection.model("User210", userSchema, `${prefix}_users`),
      Listing: connection.model("Listing210", listingSchema, `${prefix}_listings`),
      Conversation: connection.model("Conversation210", conversationSchema, `${prefix}_conversations`),
      Message: connection.model("Message210", messageSchema, `${prefix}_messages`),
    };
    const Counter = connection.model("Counter210", counterSchema, `${prefix}_counters`);
    await Promise.all([...Object.values(models), Counter].map((model) => model.init()));
    app = createApp({ database: { connection, models, allocateId: createIdAllocator(Counter) }, store: { load: async () => data } });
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
    for (const sequence of ["conversation", "message", "booking"]) await reserveIds(Counter, sequence, 0);
    await models.User.insertMany(["owner-1", "student-2", "student-3"].map((id) => ({
      id, kind: "demo", name: id, displayName: id, campusArea: "", emailVerified: false,
    })));
    // Listing 1 is owner-1's; listing 5 is student-2's; listing 6 is student-2's but paused.
    await models.Listing.insertMany([listing(1, "owner-1"), listing(5, "student-2"), listing(6, "student-2", "paused")]);
  });

  after(async () => {
    try {
      await server?.close();
    } finally {
      try {
        if (connection) for (const name of created) await connection.collection(name).drop().catch((error) => {
          if (error.code !== 26) throw new Error("Could not remove an isolated conversation test collection.");
        });
      } finally { await connection?.close(); }
    }
  });

  async function as(userId, method, path, body) {
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${await fixtureToken(app, userId)}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  let chat;

  it("starts a chat with an optional first message and reuses it from either side", async () => {
    const started = await as("owner-1", "POST", "/conversations", { listingId: 5, participantId: "student-2", text: " Hi! " });
    assert.equal(started.status, 201);
    chat = started.body;
    assert.deepEqual(chat.participantIds, ["owner-1", "student-2"]);
    assert.deepEqual(chat.messages.map((message) => message.text), ["Hi!"]);
    for (const key of ["_id", "__v", "participantKey", "createdAt", "updatedAt"]) assert.equal(Object.hasOwn(chat, key), false);
    assert.equal(Object.hasOwn(chat.messages[0], "conversationId"), false);

    const reused = await as("student-2", "POST", "/conversations", { listingId: 5, participantId: "owner-1" });
    assert.equal(reused.status, 200);
    assert.equal(reused.body.id, chat.id);
    assert.equal(await models.Conversation.countDocuments(), 1);
  });

  it("creates only one chat when both students start it at the same moment", async () => {
    const results = await Promise.all([
      as("student-3", "POST", "/conversations", { listingId: 1, participantId: "owner-1" }),
      as("student-3", "POST", "/conversations", { listingId: 1, participantId: "owner-1" }),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 201]);
    assert.equal(results[0].body.id, results[1].body.id);
    assert.equal(await models.Conversation.countDocuments({ listingId: 1 }), 1);
  });

  it("keeps the start rules: no paused listings without a booking, no unknown students", async () => {
    assert.equal((await as("student-3", "POST", "/conversations", { listingId: 6, participantId: "student-2" })).status, 403);
    assert.equal((await as("owner-1", "POST", "/conversations", { listingId: 5, participantId: "nobody" })).status, 404);
    // Only real accounts count: a sample user that exists only in the old mock data is not a student.
    data.users.push({ id: "mock-only", name: "Mock only" });
    assert.equal((await as("owner-1", "POST", "/conversations", { listingId: 1, participantId: "mock-only" })).status, 404);
    assert.equal((await as("owner-1", "POST", "/conversations", { listingId: 99, participantId: "student-2" })).status, 404);
    // student-2 has a booking of listing 1 in the shared store, so owner-1 can message them about it.
    assert.equal((await as("owner-1", "POST", "/conversations", { listingId: 1, participantId: "student-2" })).status, 201);
  });

  it("sends messages and offers, and counters the pending offer", async () => {
    assert.equal((await as("student-2", "POST", `/conversations/${chat.id}/messages`, { text: "Still free?" })).status, 201);
    const first = await as("owner-1", "POST", `/conversations/${chat.id}/offers`, { totalPrice: 10, startDate: "2099-01-10", endDate: "2099-01-12" });
    const second = await as("student-2", "POST", `/conversations/${chat.id}/offers`, { totalPrice: 8.555, startDate: "2099-01-10", endDate: "2099-01-12" });
    assert.equal(second.status, 201);
    assert.equal(second.body.totalPrice, 8.56);

    const { body } = await as("owner-1", "GET", `/conversations/${chat.id}`);
    assert.deepEqual(body.messages.map((message) => message.type), ["text", "text", "offer", "offer"]);
    assert.deepEqual(body.messages.map((message) => message.id), [...body.messages.map((message) => message.id)].sort((a, b) => a - b));
    assert.equal(body.messages.find((message) => message.id === first.body.id).status, "countered");
    assert.equal(body.messages.at(-1).status, "pending");
  });

  it("keeps only one offer pending when two are sent at the same moment", async () => {
    const offer = (price) => as("owner-1", "POST", `/conversations/${chat.id}/offers`,
      { totalPrice: price, startDate: "2099-03-01", endDate: "2099-03-03" });
    const results = await Promise.all([offer(11), offer(12), offer(13)]);
    assert.deepEqual(results.map((result) => result.status), [201, 201, 201]);
    assert.equal(await models.Message.countDocuments({ conversationId: chat.id, type: "offer", status: "pending" }), 1);
  });

  it("lets only one of two simultaneous answers to an offer win", async () => {
    const pending = await models.Message.findOne({ conversationId: chat.id, status: "pending" }).lean();
    assert.equal((await as("student-2", "POST", `/conversations/${chat.id}/offers`,
      { totalPrice: 9, startDate: "2099-03-01", endDate: "2099-03-03" })).status, 201);
    assert.equal((await models.Message.findOne({ id: pending.id })).status, "countered");
    const offer = (await as("owner-1", "GET", `/conversations/${chat.id}`)).body.messages.at(-1);
    const results = await Promise.all([
      as("owner-1", "POST", `/conversations/${chat.id}/offers/${offer.id}/decline`),
      as("owner-1", "POST", `/conversations/${chat.id}/offers/${offer.id}/decline`),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
    assert.equal((await models.Message.findOne({ id: offer.id })).status, "declined");
  });

  it("refuses invalid data before writing", async () => {
    const before = await models.Message.countDocuments();
    assert.equal((await as("owner-1", "POST", `/conversations/${chat.id}/messages`, { text: "  " })).status, 400);
    assert.equal((await as("owner-1", "POST", `/conversations/${chat.id}/messages`, { text: "a".repeat(1001) })).status, 400);
    assert.equal((await as("owner-1", "POST", `/conversations/${chat.id}/offers`, { totalPrice: -1, startDate: "2099-01-10", endDate: "2099-01-12" })).status, 400);
    assert.equal((await as("owner-1", "POST", `/conversations/${chat.id}/offers`, { totalPrice: 5, startDate: "2099-02-30", endDate: "2099-03-01" })).status, 400);
    assert.equal(await models.Message.countDocuments(), before);
  });

  it("keeps chats private to their two participants", async () => {
    assert.equal((await as("student-3", "GET", `/conversations/${chat.id}`)).status, 403);
    assert.equal((await as("student-3", "POST", `/conversations/${chat.id}/messages`, { text: "Hi" })).status, 403);
    assert.equal((await as("student-3", "GET", "/conversations/999999")).status, 404);
    assert.equal((await as("student-3", "GET", "/conversations/abc")).status, 404);
    const inbox = await as("student-3", "GET", "/conversations");
    assert.equal(inbox.body.some((conversation) => conversation.id === chat.id), false);
  });

  it("keeps chats after reconnecting, like a backend restart", async () => {
    const before = (await as("owner-1", "GET", "/conversations")).body;
    await server.close();
    await connection.close();
    connection = await connectDatabase({ uri });
    await start();
    const after = await as("owner-1", "GET", "/conversations");
    assert.equal(after.status, 200);
    assert.deepEqual(after.body, before);
    // New IDs continue after the stored ones.
    const message = await as("owner-1", "POST", `/conversations/${chat.id}/messages`, { text: "Back again." });
    assert.ok(message.body.id > Math.max(...before.flatMap((conversation) => conversation.messages.map((item) => item.id))));
  });

  it("stores item request responses in the same chat", async () => {
    data.itemRequests[0].neededBy = "2099-02-01";
    data.itemRequests[0].neededUntil = "2099-02-03";
    const { status, body } = await as("owner-1", "POST", "/item-requests/1/responses", { listingId: 1, message: "Mine is free.", totalPrice: 6 });
    assert.equal(status, 201);
    const stored = await models.Message.find({ conversationId: body.conversation.id }).sort({ id: 1 }).lean();
    assert.deepEqual(body.request.responses.at(-1).messageIds, stored.slice(-2).map((message) => message.id));
    const inbox = await as("student-2", "GET", "/conversations");
    assert.ok(inbox.body.some((conversation) => conversation.id === body.conversation.id));
  });

  it("gives two different offers accepted at the same moment different booking IDs", async () => {
    // student-2 and student-3 each offer owner-1 non-overlapping dates in their own chat.
    const chats = [];
    for (const [student, startDate, endDate] of [["student-2", "2099-05-01", "2099-05-03"], ["student-3", "2099-06-01", "2099-06-03"]]) {
      const { body: conversation } = await as(student, "POST", "/conversations", { listingId: 1, participantId: "owner-1" });
      const { status, body: offer } = await as(student, "POST", `/conversations/${conversation.id}/offers`, { totalPrice: 7, startDate, endDate });
      assert.equal(status, 201);
      chats.push([conversation.id, offer.id]);
    }
    const rentals = data.rentals.length;
    const results = await Promise.all(chats.map(([chatId, offerId]) =>
      as("owner-1", "POST", `/conversations/${chatId}/offers/${offerId}/accept`)));
    assert.deepEqual(results.map((result) => result.status), [201, 201]);
    const ids = results.map((result) => result.body.booking.id);
    assert.equal(new Set(ids).size, 2);
    const stored = await models.Message.find({ id: { $in: chats.map(([, offerId]) => offerId) } }).sort({ id: 1 }).lean();
    assert.deepEqual(stored.map((message) => message.bookingId).sort(), [...ids].sort());
    assert.equal(data.rentals.length, rentals + 2);
    assert.equal(new Set(data.rentals.map((rental) => rental.id)).size, data.rentals.length);
  });

  it("refuses a response to an item request whose requester has no account, writing nothing", async () => {
    data.itemRequests.push({
      ...data.itemRequests[0], id: 99, requesterId: "missing-student", responses: [],
      neededBy: "2099-07-01", neededUntil: "2099-07-03", status: "open",
    });
    const [conversations, messages] = await Promise.all([models.Conversation.countDocuments(), models.Message.countDocuments()]);
    const { status, body } = await as("owner-1", "POST", "/item-requests/99/responses", { listingId: 1, message: "Hi", totalPrice: 5 });
    assert.equal(status, 404);
    assert.deepEqual(body, { error: "Student not found." });
    assert.equal(await models.Conversation.countDocuments(), conversations);
    assert.equal(await models.Message.countDocuments(), messages);
    assert.equal(await models.Conversation.countDocuments({ participantIds: "missing-student" }), 0);
    assert.deepEqual(data.itemRequests.at(-1).responses, []);
  });

  it("persists direct chats and request cards, reuses concurrent starts and reads after a fresh backend (#253)", async () => {
    await models.QuickBorrowRequest.create({
      id: 253, requesterId: "student-2", itemName: "Atlas charger", neededBy: "2099-01-01",
      borrowDuration: "Two hours", approximateArea: "Library", details: "Isolated test", createdAt: new Date().toISOString(),
    });
    const reference = { type: "quick", id: 253 };
    const opens = await Promise.all(Array.from({ length: 3 }, () => as("owner-1", "POST", "/conversations", {
      participantId: "student-2", reference,
    })));
    assert.deepEqual(opens.map((result) => result.status).sort(), [200, 200, 201]);
    assert.equal(new Set(opens.map((result) => result.body.id)).size, 1);
    const direct = opens[0].body;
    assert.equal(direct.listingId, null);
    assert.deepEqual(direct.messages, []);
    assert.equal(await models.Conversation.countDocuments({ listingId: null }), 1);
    const sent = await as("owner-1", "POST", `/conversations/${direct.id}/messages`, { text: "I have one", reference });
    assert.equal(sent.status, 201);
    assert.equal(sent.body.reference.title, "Atlas charger");
    assert.deepEqual((await models.Message.findOne({ id: sent.body.id }).lean()).reference, reference);
    await server.close();
    await connection.close();
    connection = await connectDatabase({ uri });
    await start();
    const read = await as("student-2", "GET", `/conversations/${direct.id}`);
    assert.deepEqual(read.body.messages[0], sent.body);
    assert.equal((await as("student-3", "GET", `/conversations/${direct.id}`)).status, 403);
    assert.equal((await as("student-3", "POST", `/conversations/${direct.id}/messages`, { text: "No", reference })).status, 403);
    await models.QuickBorrowRequest.deleteOne({ id: 253 });
    const unavailable = await as("student-2", "GET", `/conversations/${direct.id}`);
    assert.deepEqual(unavailable.body.messages[0].reference, { ...reference, available: false });
    assert.equal(unavailable.body.messages[0].text, "I have one");
    assert.equal((await as("owner-1", "POST", `/conversations/${direct.id}/messages`, { text: "Again", reference })).status, 409);
    assert.equal(await models.Message.countDocuments({ conversationId: direct.id }), 1);
  });

});
