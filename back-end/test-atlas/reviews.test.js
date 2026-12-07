import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "mocha";
import { loadEnvironment } from "../config.js";
import { createIdAllocator, reserveIds } from "../database/allocateId.js";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { bookingSchema } from "../models/booking.js";
import { bookingLockSchema } from "../models/bookingLock.js";
import { reviewSchema } from "../models/review.js";
import { counterSchema } from "../models/counter.js";
import { userSchema } from "../models/user.js";
import { createTestApp as createApp, fixtureToken } from "../test/helpers/app.js";
import { mockData } from "../test/fixtures.js";
import { startTestServer } from "../test/helpers/server.js";

loadEnvironment({ directory: fileURLToPath(new URL("../", import.meta.url)) });

// Reviews and reputation (#216) against an isolated set of Atlas collections.
// Bookings are requested, confirmed, picked up and returned through the API first.
describe("Atlas review persistence (#216, explicit opt-in)", function () {
  this.timeout(60000);
  const prefix = `test216_${randomUUID().replaceAll("-", "")}`;
  const names = {
    users: `${prefix}_users`, bookings: `${prefix}_bookings`, counters: `${prefix}_counters`, locks: `${prefix}_locks`,
    reviews: `${prefix}_reviews`,
  };
  const data = mockData();
  data.users.push({ id: "student-3", name: "Third student" });
  const created = [];
  const people = ["owner-1", "student-2", "student-3"];
  const tokens = {};
  let uri;
  let connection;
  let Review;
  let server;
  let nextMonth = 0;

  before(async () => {
    uri = process.env.TEST_MONGODB_URI;
    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri))) {
      throw new Error("Set TEST_MONGODB_URI to a dedicated Atlas database named dormshare_test or dormshare_test_<suffix>.");
    }
    connection = await connectDatabase({ uri });
    for (const name of Object.values(names)) {
      await connection.createCollection(name);
      created.push(name);
    }
    const User = connection.model("User216", userSchema, names.users);
    const Booking = connection.model("Booking216", bookingSchema, names.bookings);
    const Counter = connection.model("Counter216", counterSchema, names.counters);
    const BookingLock = connection.model("BookingLock216", bookingLockSchema, names.locks);
    Review = connection.model("Review216", reviewSchema, names.reviews);
    await Promise.all([User.init(), Booking.init(), Counter.init(), BookingLock.init(), Review.init()]);
    await reserveIds(Counter, "booking", 0);
    await reserveIds(Counter, "review", 0);
    for (const id of people) {
      await User.create({ id, kind: "demo", name: id, displayName: id, campusArea: "", emailVerified: false });
    }
    const app = createApp({
      database: { connection, models: { User, Booking, BookingLock, Review }, allocateId: createIdAllocator(Counter) },
      store: { load: async () => data },
    });
    for (const id of people) tokens[id] = await fixtureToken(app, id);
    server = await startTestServer(app);
  });

  after(async () => {
    try {
      await server?.close();
    } finally {
      try {
        if (connection) for (const name of created) await connection.collection(name).drop().catch((error) => {
          if (error.code !== 26) throw new Error("Could not remove the isolated review test collections.");
        });
      } finally { await connection?.close(); }
    }
  });

  async function api(method, path, body, user) {
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  // A completed booking of owner-1's lamp for student-2, in its own month, made
  // through the booking and handoff routes.
  async function completedBooking() {
    nextMonth += 1;
    const month = String(nextMonth).padStart(2, "0");
    const requested = await api("POST", "/bookings",
      { listingId: 1, startDate: `2034-${month}-01`, endDate: `2034-${month}-03` }, "student-2");
    assert.equal(requested.status, 201);
    const { id } = requested.body;
    assert.equal((await api("PATCH", `/bookings/${id}/status`, { status: "confirmed" }, "owner-1")).status, 200);
    assert.equal((await api("POST", `/handoff/${id}/pickup`, { condition: "As described" }, "student-2")).status, 200);
    return id;
  }
  const complete = async (id) =>
    assert.equal((await api("POST", `/handoff/${id}/return`, { condition: "As described" }, "owner-1")).status, 200);
  const rating = { communicationRating: 5, itemCareRating: 4, overallRating: 4, comment: "  Smooth handoff.  " };

  it("saves both participants' reviews and keeps them after a reconnect", async () => {
    const id = await completedBooking();
    // Not reviewable until the return is confirmed.
    assert.equal((await api("POST", "/reviews", { bookingId: id, ...rating }, "student-2")).status, 409);
    await complete(id);

    const borrower = await api("POST", "/reviews", { bookingId: id, ...rating }, "student-2");
    assert.equal(borrower.status, 201);
    assert.equal(borrower.body.reviewedUserId, "owner-1");
    assert.equal(borrower.body.comment, "Smooth handoff.");
    assert.match(borrower.body.createdAt, /^\d{4}-\d{2}-\d{2}$/);
    for (const key of ["_id", "__v"]) assert.equal(Object.hasOwn(borrower.body, key), false);
    const owner = await api("POST", "/reviews", { bookingId: id, ...rating, overallRating: 2 }, "owner-1");
    assert.equal(owner.status, 201);
    assert.equal(owner.body.reviewedUserId, "student-2");

    const fresh = await connectDatabase({ uri });
    try {
      const stored = await fresh.collection(names.reviews).find({ bookingId: id }).sort({ id: 1 }).toArray();
      assert.deepEqual(stored.map((review) => [review.reviewerId, review.reviewedUserId, review.overallRating]),
        [["student-2", "owner-1", 4], ["owner-1", "student-2", 2]]);
    } finally { await fresh.close(); }
    assert.equal((await api("GET", `/bookings/${id}/review`, undefined, "student-2")).body.id, borrower.body.id);
  });

  it("allows one review per participant per booking, even two at once", async () => {
    const id = await completedBooking();
    await complete(id);
    const results = await Promise.all([1, 2].map(() => api("POST", "/reviews", { bookingId: id, ...rating }, "student-2")));
    assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
    assert.equal((await api("POST", "/reviews", { bookingId: id, ...rating }, "student-2")).status, 409);
    assert.equal(await Review.countDocuments({ bookingId: id, reviewerId: "student-2" }), 1);
  });

  it("refuses outsiders and invalid reviews without writing", async () => {
    const id = await completedBooking();
    await complete(id);
    assert.equal((await api("POST", "/reviews", { bookingId: id, ...rating }, "student-3")).status, 403);
    assert.equal((await api("GET", `/bookings/${id}/review`, undefined, "student-3")).status, 403);
    for (const body of [{ ...rating, overallRating: 6 }, { ...rating, itemCareRating: 4.5 }, { ...rating, comment: "x".repeat(501) }]) {
      assert.equal((await api("POST", "/reviews", { bookingId: id, ...body }, "student-2")).status, 400);
    }
    assert.equal(await Review.countDocuments({ bookingId: id }), 0);
  });

  it("builds reputation from saved reviews without private account details", async () => {
    const response = await fetch(`${server.baseUrl}/api/users/owner-1/reputation`);
    const reputation = await response.json();
    assert.equal(response.status, 200);
    const received = await Review.find({ reviewedUserId: "owner-1" }).lean();
    assert.equal(reputation.reviews.length, received.length);
    const average = received.reduce((sum, review) => sum + review.overallRating, 0) / received.length;
    assert.equal(reputation.averageRating, average);
    assert.deepEqual(Object.keys(reputation.user).sort(), ["completedRentals", "id", "name"]);
    assert.equal(reputation.user.completedRentals, 3);
    assert.equal((await fetch(`${server.baseUrl}/api/users/nobody/reputation`)).status, 404);
  });
});
