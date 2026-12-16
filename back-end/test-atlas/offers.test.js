import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "mocha";
import { loadEnvironment } from "../config.js";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { createIdAllocator, reserveIds } from "../database/allocateId.js";
import { bookingSchema } from "../models/booking.js";
import { bookingLockSchema } from "../models/bookingLock.js";
import { counterSchema } from "../models/counter.js";
import { conversationSchema, messageSchema } from "../models/conversation.js";
import { listingSchema } from "../models/listing.js";
import { userSchema } from "../models/user.js";
import { createTestApp as createApp, fixtureToken } from "../test/helpers/app.js";
import { mockData } from "../test/fixtures.js";
import { startTestServer } from "../test/helpers/server.js";

loadEnvironment({ directory: fileURLToPath(new URL("../", import.meta.url)) });

// Accepting a chat offer in MongoDB (#211): the offer and its confirmed Booking are
// saved together, against isolated, randomly named Atlas collections.
describe("Atlas offer acceptance (#211, explicit opt-in)", function () {
  this.timeout(60000);
  const prefix = `test211_${randomUUID().replaceAll("-", "")}`;
  const names = ["users", "listings", "counters", "conversations", "messages", "bookings", "bookingLocks"];
  const created = [];
  const data = { ...mockData(), conversations: [], rentals: [] };
  let uri;
  let connection;
  let app;
  let server;
  let models;
  let dates = 0;

  const listing = (id, ownerId) => ({
    id, ownerId, title: `Item ${id}`, category: "Study supplies", description: "Test item.",
    price: 5, image: "https://picsum.photos/seed/test/320/240", rentalTerms: "Return clean.", status: "published",
  });

  async function start() {
    models = {
      User: connection.model("User211", userSchema, `${prefix}_users`),
      Listing: connection.model("Listing211", listingSchema, `${prefix}_listings`),
      Conversation: connection.model("Conversation211", conversationSchema, `${prefix}_conversations`),
      Message: connection.model("Message211", messageSchema, `${prefix}_messages`),
      Booking: connection.model("Booking211", bookingSchema, `${prefix}_bookings`),
      BookingLock: connection.model("BookingLock211", bookingLockSchema, `${prefix}_bookingLocks`),
    };
    const Counter = connection.model("Counter211", counterSchema, `${prefix}_counters`);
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
    await models.Listing.insertMany([listing(1, "owner-1"), listing(2, "owner-1")]);
  });

  after(async () => {
    try {
      await server?.close();
    } finally {
      try {
        if (connection) for (const name of created) await connection.collection(name).drop().catch((error) => {
          if (error.code !== 26) throw new Error("Could not remove an isolated offer test collection.");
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

  // A fresh pair of dates for each offer, so tests don't overlap unless they mean to.
  const nextDates = () => {
    dates += 1;
    const month = String(dates).padStart(2, "0");
    return { startDate: `2098-${month}-01`, endDate: `2098-${month}-04` };
  };

  // student sends owner-1 an offer about the listing; returns the chat and offer IDs.
  async function offerFrom(student, listingId, offerDates, totalPrice = 12) {
    const { body: chat } = await as(student, "POST", "/conversations", { listingId, participantId: "owner-1" });
    const { status, body: offer } = await as(student, "POST", `/conversations/${chat.id}/offers`, { totalPrice, ...offerDates });
    assert.equal(status, 201);
    return { chatId: chat.id, offerId: offer.id };
  }
  const accept = (user, { chatId, offerId }) => as(user, "POST", `/conversations/${chatId}/offers/${offerId}/accept`);
  const storedOffer = (offerId) => models.Message.findOne({ id: offerId }).lean();

  it("saves the accepted offer and a confirmed booking together", async () => {
    const offerDates = nextDates();
    const ids = await offerFrom("student-2", 1, offerDates);
    const { status, body } = await accept("owner-1", ids);
    assert.equal(status, 201);
    assert.deepEqual(body.booking, {
      id: body.booking.id, listingId: 1, ownerId: "owner-1", borrowerId: "student-2", ...offerDates,
      status: "confirmed", terms: { pricePerDay: 5, rentalTerms: "Return clean.", message: "Terms agreed in chat." },
      totalPrice: 12, createdAt: body.booking.createdAt,
      notificationEventAt: body.booking.notificationEventAt, extensionRequest: null,
    });
    assert.equal(body.offer.status, "accepted");
    assert.equal(body.offer.bookingId, body.booking.id);

    const stored = await models.Booking.findOne({ id: body.booking.id }).lean();
    assert.equal(stored.sourceOfferId, ids.offerId);
    assert.equal(stored.status, "confirmed");
    assert.match(body.booking.notificationEventAt, /^\d{4}-\d{2}-\d{2}T.*Z$/);
    assert.equal(stored.notificationEventAt, body.booking.notificationEventAt);
    const answered = await storedOffer(ids.offerId);
    assert.equal(answered.status, "accepted");
    assert.equal(answered.bookingId, stored.id);
    assert.equal(data.rentals.length, 0, "nothing goes to the old shared store");
  });

  it("opens the booking for both students and no one else", async () => {
    const { body } = await accept("owner-1", await offerFrom("student-2", 1, nextDates()));
    for (const user of ["owner-1", "student-2"]) {
      const view = await as(user, "GET", `/bookings/${body.booking.id}`);
      assert.equal(view.status, 200);
      assert.deepEqual(view.body, body.booking);
      assert.equal(Object.hasOwn(view.body, "sourceOfferId"), false);
    }
    assert.equal((await as("student-3", "GET", `/bookings/${body.booking.id}`)).status, 403);
  });

  it("keeps the permission rules", async () => {
    const ids = await offerFrom("student-2", 1, nextDates());
    assert.equal((await accept("student-2", ids)).status, 403, "you can't accept your own offer");
    assert.equal((await accept("student-3", ids)).status, 403, "outsiders can't open the chat");
    assert.equal((await storedOffer(ids.offerId)).status, "pending");
    assert.equal(await models.Booking.countDocuments({ sourceOfferId: ids.offerId }), 0);
  });

  it("creates exactly one booking when the same offer is accepted twice at once", async () => {
    const ids = await offerFrom("student-2", 1, nextDates());
    const results = await Promise.all([accept("owner-1", ids), accept("owner-1", ids)]);
    assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
    assert.equal(await models.Booking.countDocuments({ sourceOfferId: ids.offerId }), 1);
    assert.equal((await accept("owner-1", ids)).status, 409);
  });

  it("confirms only one of two overlapping offers for the same listing", async () => {
    const offerDates = nextDates();
    const first = await offerFrom("student-2", 1, offerDates);
    const second = await offerFrom("student-3", 1, { ...offerDates, startDate: offerDates.startDate.replace(/01$/, "02") });
    const results = await Promise.all([accept("owner-1", first), accept("owner-1", second)]);
    assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
    const loser = results.find((result) => result.status === 409);
    assert.equal(loser.body.error, "Those dates are unavailable for this listing.");
    const statuses = [await storedOffer(first.offerId), await storedOffer(second.offerId)].map((offer) => offer.status).sort();
    assert.deepEqual(statuses, ["accepted", "pending"]);
    assert.equal(await models.Booking.countDocuments({ listingId: 1, startDate: { $in: [offerDates.startDate, offerDates.startDate.replace(/01$/, "02")] } }), 1);
  });

  it("refuses an offer that overlaps a confirmed regular booking", async () => {
    const offerDates = nextDates();
    const request = await as("student-3", "POST", "/bookings", { listingId: 2, ...offerDates });
    assert.equal((await as("owner-1", "PATCH", `/bookings/${request.body.id}/status`, { status: "confirmed" })).status, 200);
    const ids = await offerFrom("student-2", 2, offerDates);
    const { status } = await accept("owner-1", ids);
    assert.equal(status, 409);
    assert.equal((await storedOffer(ids.offerId)).status, "pending");
  });

  it("leaves the offer pending when the booking can't be saved", async () => {
    const ids = await offerFrom("student-2", 1, nextDates());
    // A booking already claims this offer, so saving another one fails inside the transaction.
    await models.Booking.create({
      id: 999999, listingId: 2, ownerId: "owner-1", borrowerId: "student-3", startDate: "2097-01-01", endDate: "2097-01-02",
      status: "cancelled", terms: { pricePerDay: 5 }, totalPrice: 5, createdAt: "2026-01-01", sourceOfferId: ids.offerId,
    });
    const { status } = await accept("owner-1", ids);
    assert.equal(status, 409);
    const offer = await storedOffer(ids.offerId);
    assert.equal(offer.status, "pending", "the offer's answer was rolled back with the booking");
    assert.equal(offer.bookingId, undefined);
    assert.equal(await models.Booking.countDocuments({ sourceOfferId: ids.offerId }), 1);
  });

  it("keeps declines and the booking after reconnecting, like a backend restart", async () => {
    const declined = await offerFrom("student-2", 1, nextDates());
    assert.equal((await as("owner-1", "POST", `/conversations/${declined.chatId}/offers/${declined.offerId}/decline`)).status, 200);
    const { body } = await accept("owner-1", await offerFrom("student-2", 1, nextDates()));
    await server.close();
    await connection.close();
    connection = await connectDatabase({ uri });
    await start();
    assert.equal((await storedOffer(declined.offerId)).status, "declined");
    assert.equal((await accept("owner-1", declined)).status, 409);
    const view = await as("student-2", "GET", `/bookings/${body.booking.id}`);
    assert.equal(view.status, 200);
    assert.deepEqual(view.body, body.booking);
  });
});
