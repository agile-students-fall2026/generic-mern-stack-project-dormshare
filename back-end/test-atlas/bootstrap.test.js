import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "mocha";
import { validateMockData } from "../../shared/validateMockData.mjs";
import { loadEnvironment } from "../config.js";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { createIdAllocator, reserveIds } from "../database/allocateId.js";
import { bookingSchema } from "../models/booking.js";
import { bookingLockSchema } from "../models/bookingLock.js";
import { counterSchema } from "../models/counter.js";
import { conversationSchema, messageSchema } from "../models/conversation.js";
import { itemRequestSchema } from "../models/itemRequest.js";
import { listingSchema } from "../models/listing.js";
import { notificationReadSchema } from "../models/notificationRead.js";
import { reviewSchema } from "../models/review.js";
import { userSchema } from "../models/user.js";
import { createTestApp as createApp, fixtureToken } from "../test/helpers/app.js";
import { mockData } from "../test/fixtures.js";
import { startTestServer } from "../test/helpers/server.js";

loadEnvironment({ directory: fileURLToPath(new URL("../", import.meta.url)) });

// The shared bootstrap reads migrated features from MongoDB and sends only what the
// current user may see (#219), against isolated, randomly named Atlas collections.
describe("Atlas bootstrap from the database (#219, explicit opt-in)", function () {
  this.timeout(60000);
  const prefix = `test219_${randomUUID().replaceAll("-", "")}`;
  const names = ["users", "listings", "counters", "conversations", "messages", "bookings", "bookingLocks", "itemRequests", "reviews", "notificationReads"];
  const created = [];
  // The old shared store still holds a rental and item request for the viewer; with
  // the models registered, neither should reach the bootstrap.
  const data = mockData();
  // A sample user only in the in-memory store, not in the users collection.
  data.users.push({ id: "mockaroo-9", name: "Sample person" });
  let connection;
  let app;
  let server;
  let models;
  // How often a route read the in-memory store. With every model registered, never.
  let storeLoads = 0;

  const listing = (id, ownerId, status = "published") => ({
    id, ownerId, title: `Item ${id}`, category: "Study supplies", description: "Test item.",
    price: 5, image: "https://picsum.photos/seed/test/320/240", rentalTerms: "Return clean.", status,
  });
  const booking = (id, listingId, ownerId, borrowerId, status = "confirmed") => ({
    id, listingId, ownerId, borrowerId, startDate: "2099-01-01", endDate: "2099-01-03", status,
    terms: { pricePerDay: 5, rentalTerms: "Return clean.", message: "" }, totalPrice: 10, createdAt: "2026-11-01",
    extensionRequest: null,
  });
  const itemRequest = (id, requesterId, responses = []) => ({
    id, requesterId, itemName: `Thing ${id}`, neededBy: "2099-02-01", neededUntil: "2099-02-03",
    approximateArea: "Library", targetPrice: null, details: "", status: "open", responses,
    createdAt: `2026-11-0${id}T09:00:00Z`,
  });

  before(async () => {
    const uri = process.env.TEST_MONGODB_URI;
    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri))) {
      throw new Error("Set TEST_MONGODB_URI to a dedicated Atlas database named dormshare_test or dormshare_test_<suffix>.");
    }
    connection = await connectDatabase({ uri });
    for (const name of names) {
      await connection.createCollection(`${prefix}_${name}`);
      created.push(`${prefix}_${name}`);
    }
    models = {
      User: connection.model("User219", userSchema, `${prefix}_users`),
      Listing: connection.model("Listing219", listingSchema, `${prefix}_listings`),
      Conversation: connection.model("Conversation219", conversationSchema, `${prefix}_conversations`),
      Message: connection.model("Message219", messageSchema, `${prefix}_messages`),
      Booking: connection.model("Booking219", bookingSchema, `${prefix}_bookings`),
      BookingLock: connection.model("BookingLock219", bookingLockSchema, `${prefix}_bookingLocks`),
      ItemRequest: connection.model("ItemRequest219", itemRequestSchema, `${prefix}_itemRequests`),
      Review: connection.model("Review219", reviewSchema, `${prefix}_reviews`),
      NotificationRead: connection.model("NotificationRead219", notificationReadSchema, `${prefix}_notificationReads`),
    };
    const Counter = connection.model("Counter219", counterSchema, `${prefix}_counters`);
    await Promise.all([...Object.values(models), Counter].map((model) => model.init()));
    for (const sequence of ["conversation", "message", "booking", "itemRequest", "review"]) await reserveIds(Counter, sequence, 100);
    app = createApp({
      database: { connection, models, allocateId: createIdAllocator(Counter) },
      store: { load: async () => { storeLoads += 1; return data; } }, demoLogin: true,
    });
    server = await startTestServer(app);

    await models.User.insertMany(["owner-1", "student-2", "student-3", "student-4"].map((id) => ({
      id, kind: "demo", name: id, displayName: id, campusArea: "", emailVerified: false,
    })));
    await models.Listing.insertMany([
      listing(11, "owner-1"),                // published
      listing(12, "student-2", "paused"),    // the viewer's own, paused
      listing(13, "student-3", "paused"),    // someone else's, but the viewer booked it
      listing(14, "student-4", "paused"),    // someone else's, nothing to do with the viewer
    ]);
    await models.Booking.insertMany([
      booking(21, 11, "owner-1", "student-2"),               // viewer borrows
      booking(22, 12, "student-2", "student-3", "completed"), // viewer lends
      booking(23, 13, "student-3", "student-2", "cancelled"), // viewer borrowed a now-paused listing
      booking(24, 14, "student-4", "student-3"),             // unrelated
    ]);
    await models.Conversation.create({ id: 31, listingId: 11, participantIds: ["student-3", "owner-1"] });
    await models.Message.create({ id: 41, conversationId: 31, senderId: "student-3", type: "text", text: "Hi", sentAt: "2026-11-01T09:00:00Z" });
    await models.Conversation.create({ id: 32, listingId: 11, participantIds: ["student-2", "owner-1"] });
    await models.Message.create({ id: 42, conversationId: 32, senderId: "student-2", type: "text", text: "Mine", sentAt: "2026-11-01T09:00:00Z" });
    await models.ItemRequest.insertMany([
      itemRequest(1, "student-2"),                                                                   // viewer's own
      itemRequest(2, "owner-1", [{ responderId: "student-2", conversationId: 32, messageIds: [42] }]), // viewer responded
      itemRequest(3, "owner-1", [{ responderId: "student-3", conversationId: 31, messageIds: [41] }]), // someone else responded
      itemRequest(4, "student-4"),                                                                   // unrelated
    ]);
  });

  after(async () => {
    try {
      await server?.close();
    } finally {
      try {
        if (connection) for (const name of created) await connection.collection(name).drop().catch((error) => {
          if (error.code !== 26) throw new Error("Could not remove an isolated bootstrap test collection.");
        });
      } finally { await connection?.close(); }
    }
  });

  async function bootstrap(userId) {
    const headers = userId ? { authorization: `Bearer ${await fixtureToken(app, userId)}` } : {};
    const response = await fetch(`${server.baseUrl}/api/mock-data`, { headers });
    assert.equal(response.status, 200);
    return response.json();
  }
  const ids = (items) => items.map((item) => item.id).sort((a, b) => a - b);

  it("retains a notification event timestamp when a booking is reloaded", async () => {
    const timestamp = "2026-12-16T10:15:30.000Z";

    await models.Booking.create({
      ...booking(97, 11, "owner-1", "student-2", "requested"),
      notificationEventAt: timestamp,
    });

    const reloaded = await models.Booking.findOne({ id: 97 });
    assert.equal(reloaded.toJSON().notificationEventAt, timestamp);

    const response = await fetch(`${server.baseUrl}/api/notifications`, {
      headers: {
        authorization: `Bearer ${await fixtureToken(app, "owner-1")}`,
      },
    });
    assert.equal(response.status, 200);
    const notifications = await response.json();
    const notification = notifications.find(
      (item) => item.id === "rental-97-requested"
    );
    assert.equal(notification?.createdAt, timestamp);

    await models.Booking.deleteOne({ id: 97 });
  });

  it("reads bookings and listings from MongoDB, only the viewer's", async () => {
    const body = await bootstrap("student-2");
    assert.deepEqual(ids(body.rentals), [21, 22, 23], "the old shared store's rentals are not sent");
    assert.deepEqual(ids(body.listings), [11, 12, 13], "an unrelated paused listing stays private");
    for (const record of [...body.rentals, ...body.listings]) {
      for (const key of ["_id", "__v", "updatedAt", "sourceOfferId"]) assert.equal(Object.hasOwn(record, key), false);
    }
    assert.doesNotThrow(() => validateMockData(body), "the frontend accepts the bootstrap");
  });

  it("takes users from the users collection and leaves Quick Borrow to the board", async () => {
    const body = await bootstrap("student-2");
    assert.deepEqual(body.users.map((user) => user.id).sort(), ["owner-1", "student-2", "student-3", "student-4"]);
    for (const user of body.users) assert.deepEqual(Object.keys(user).sort(), ["id", "name"]);
    assert.equal(Object.hasOwn(body, "quickBorrowRequests"), false);
  });

  it("sends only the viewer's item requests and the ones they responded to", async () => {
    const body = await bootstrap("student-2");
    assert.deepEqual(ids(body.itemRequests), [1, 2]);
    assert.deepEqual(body.itemRequests.find((item) => item.id === 2).responses.map((reply) => reply.responderId), ["student-2"]);
    assert.deepEqual(ids(body.conversations), [32]);
  });

  it("sends no private records without a signed-in user", async () => {
    const body = await bootstrap();
    assert.deepEqual(body.rentals, []);
    assert.deepEqual(body.conversations, []);
    assert.deepEqual(body.itemRequests, []);
    assert.deepEqual(ids(body.listings), [11]);
    assert.deepEqual(body.users.map((user) => user.id), ["owner-1"], "only the owner of the listing they can see");
    assert.doesNotThrow(() => validateMockData(body));
  });

  it("counts demo users' borrowed bookings from MongoDB", async () => {
    const response = await fetch(`${server.baseUrl}/api/auth/demo-users`);
    const users = new Map((await response.json()).map((user) => [user.id, user]));
    assert.equal(users.get("student-2").borrowedRentals, 2);
    assert.equal(users.get("student-3").borrowedRentals, 2);
    assert.equal(users.get("owner-1").borrowedRentals, 0);
  });

  it("takes reviews from MongoDB and never reads the in-memory store", async () => {
    await models.Review.create({
      id: 61, bookingId: 22, reviewerId: "student-3", reviewedUserId: "student-2",
      communicationRating: 5, itemCareRating: 4, overallRating: 5, comment: "Smooth.", createdAt: "2026-11-05",
    });
    const body = await bootstrap("student-2");
    assert.deepEqual(body.reviews.map((review) => review.id), [61], "only the review of the viewer's completed booking");
    assert.equal(Object.hasOwn(body.reviews[0], "_id"), false);
    assert.doesNotThrow(() => validateMockData(body));
    await bootstrap();
    await fetch(`${server.baseUrl}/api/auth/demo-users`);
    assert.equal(storeLoads, 0, "the running server reads only MongoDB");
  });

  it("uses persisted chosen names across public views and reflects profile edits without private fields", async () => {
    const ownerId = "account-public-owner";
    const borrowerId = "account-public-borrower";
    const people = [
      { id: ownerId, name: "Legacy owner", displayName: "Chosen Owner", email: "public-owner-test@nyu.edu" },
      { id: borrowerId, name: "Legacy borrower", displayName: "Chosen Borrower", email: "public-borrower-test@nyu.edu" },
    ];
    await models.User.create(people.map((person) => ({ ...person, kind: "registered", emailVerified: true,
      campusArea: "Private campus", salt: "a".repeat(32), passwordHash: Buffer.alloc(32, 1),
      verificationDigest: "b".repeat(64), recoveryFence: "00000000-0000-4000-8000-000000000001" })));
    await models.Listing.create(listing(15, ownerId));
    await models.Booking.create([
      booking(25, 15, ownerId, borrowerId, "completed"),
      booking(26, 15, ownerId, borrowerId, "requested"),
    ]);
    await models.Review.create({ id: 62, bookingId: 25, reviewerId: borrowerId, reviewedUserId: ownerId,
      communicationRating: 5, itemCareRating: 5, overallRating: 5, comment: "Synthetic review.", createdAt: "2026-11-05" });
    const ownerToken = await fixtureToken(app, ownerId);
    const borrowerToken = await fixtureToken(app, borrowerId);
    async function get(path, token) {
      const response = await fetch(`${server.baseUrl}/api${path}`, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
      assert.equal(response.status, 200);
      return response.json();
    }
    const signedIn = await bootstrap(borrowerId);
    assert.deepEqual(signedIn.users.find((person) => person.id === ownerId), { id: ownerId, name: "Chosen Owner" });
    assert.deepEqual(signedIn.users.find((person) => person.id === borrowerId), { id: borrowerId, name: "Chosen Borrower" });
    const signedOut = await bootstrap();
    assert.deepEqual(signedOut.users.find((person) => person.id === ownerId), { id: ownerId, name: "Chosen Owner" });
    assert.equal(signedOut.users.some((person) => person.id === borrowerId), false);
    const reputation = await get(`/users/${ownerId}/reputation`);
    assert.deepEqual(reputation.user, { id: ownerId, name: "Chosen Owner", completedRentals: 1 });
    assert.equal(reputation.reviews[0].reviewerName, "Chosen Borrower");
    const dashboard = await get("/owner/dashboard?search=Chosen%20Borrower", ownerToken);
    assert.equal(dashboard.rentals.length, 2);
    assert.ok(dashboard.rentals.every((rental) => rental.borrowerName === "Chosen Borrower"));
    const notifications = await get("/notifications", ownerToken);
    assert.ok(notifications.some((item) => item.id === "rental-26-requested" && item.message.includes("Chosen Borrower")));
    const publicJson = JSON.stringify({ signedIn, signedOut, reputation, dashboard, notifications });
    for (const field of ["email", "salt", "passwordHash", "authVersion", "verificationDigest", "recoveryFence", "token"]) {
      assert.equal(publicJson.includes(`"${field}":`), false, field);
    }
    for (const value of [...people.flatMap((person) => [person.name, person.email]), "Private campus"]) {
      assert.equal(publicJson.includes(value), false, value);
    }
    const edited = await fetch(`${server.baseUrl}/api/users/me`, { method: "PUT",
      headers: { authorization: `Bearer ${borrowerToken}`, "content-type": "application/json" },
      body: JSON.stringify({ displayName: "Edited Borrower", campusArea: "Library" }) });
    assert.equal(edited.status, 200);
    assert.equal((await edited.json()).user.email, people[1].email);
    assert.equal((await get(`/users/${ownerId}/reputation`)).reviews[0].reviewerName, "Edited Borrower");
    assert.ok((await get("/owner/dashboard", ownerToken)).rentals.every((rental) => rental.borrowerName === "Edited Borrower"));
    assert.equal((await bootstrap(borrowerId)).users.find((person) => person.id === borrowerId).name, "Edited Borrower");
    assert.ok((await get("/notifications", ownerToken)).some((item) => item.id === "rental-26-requested" && item.message.includes("Edited Borrower")));
    assert.equal(storeLoads, 0);
  });
});
