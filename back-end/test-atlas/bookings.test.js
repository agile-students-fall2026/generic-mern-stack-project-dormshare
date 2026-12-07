import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "mocha";
import { loadEnvironment } from "../config.js";
import { createIdAllocator, reserveIds } from "../database/allocateId.js";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { bookingSchema } from "../models/booking.js";
import { bookingLockSchema } from "../models/bookingLock.js";
import { counterSchema } from "../models/counter.js";
import { userSchema } from "../models/user.js";
import { createTestApp as createApp, fixtureToken } from "../test/helpers/app.js";
import { mockData } from "../test/fixtures.js";
import { startTestServer } from "../test/helpers/server.js";

loadEnvironment({ directory: fileURLToPath(new URL("../", import.meta.url)) });

// Booking persistence (#207, #208) against an isolated set of Atlas collections.
// Listings still come from the fixture store until #205's Listing model lands.
describe("Atlas booking persistence (#207, #208, explicit opt-in)", function () {
  this.timeout(60000);
  const prefix = `test207_${randomUUID().replaceAll("-", "")}`;
  const names = {
    users: `${prefix}_users`, bookings: `${prefix}_bookings`, counters: `${prefix}_counters`, locks: `${prefix}_locks`,
  };
  const data = mockData();
  data.users.push({ id: "student-3", name: "Third student" });
  data.listings.push({ ...data.listings[0], id: 2, title: "Kettle", price: 1.5 });
  const created = [];
  let uri;
  let connection;
  let Booking;
  const interleave = [];
  const beforeNextUpdate = (fn) => interleave.push(fn);
  let app;
  let server;
  const tokens = {};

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
    const User = connection.model("User207", userSchema, names.users);
    // Same schema plus a test-only hook: beforeNextUpdate(fn) runs fn right before
    // the next conditional update, as if another request got in between.
    const schema = bookingSchema.clone();
    schema.pre("findOneAndUpdate", async () => {
      const hook = interleave.shift();
      if (hook) await hook();
    });
    Booking = connection.model("Booking207", schema, names.bookings);
    const Counter = connection.model("Counter207", counterSchema, names.counters);
    const BookingLock = connection.model("BookingLock208", bookingLockSchema, names.locks);
    await Promise.all([User.init(), Booking.init(), Counter.init(), BookingLock.init()]);
    await reserveIds(Counter, "booking", 0);
    for (const id of ["owner-1", "student-2", "student-3"]) {
      await User.create({ id, kind: "demo", name: id, displayName: id, campusArea: "", emailVerified: false });
    }
    app = createApp({
      database: { connection, models: { User, Booking, BookingLock }, allocateId: createIdAllocator(Counter) },
      store: { load: async () => data },
    });
    for (const id of ["owner-1", "student-2", "student-3"]) tokens[id] = await fixtureToken(app, id);
    server = await startTestServer(app);
  });

  after(async () => {
    try {
      await server?.close();
    } finally {
      try {
        if (connection) for (const name of created) await connection.collection(name).drop().catch((error) => {
          if (error.code !== 26) throw new Error("Could not remove the isolated booking test collections.");
        });
      } finally { await connection?.close(); }
    }
  });

  async function api(method, path, body, user = "student-2") {
    const response = await fetch(`${server.baseUrl}/api/bookings${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  const request = (dates, user = "student-2", listingId = 1) =>
    api("POST", "", { listingId, ...dates, message: "Synthetic booking" }, user);

  it("stores a request with allocated IDs and returns the existing response shape", async () => {
    const first = await request({ startDate: "2031-01-01", endDate: "2031-01-04" });
    assert.equal(first.status, 201);
    assert.equal(first.body.status, "requested");
    assert.equal(first.body.ownerId, "owner-1");
    assert.equal(first.body.borrowerId, "student-2");
    assert.equal(first.body.totalPrice, 15);
    assert.deepEqual(first.body.terms, { pricePerDay: 5, rentalTerms: "Return clean.", message: "Synthetic booking" });
    assert.match(first.body.createdAt, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(first.body.extensionRequest, null);
    for (const key of ["_id", "__v", "updatedAt", "sourceOfferId"]) assert.equal(Object.hasOwn(first.body, key), false);

    const parallel = await Promise.all([1, 2, 3].map((index) =>
      request({ startDate: `2031-02-0${index}`, endDate: `2031-02-0${index + 1}` }, "student-3", 2)));
    assert.ok(parallel.every((result) => result.status === 201));
    assert.equal(new Set([first.body.id, ...parallel.map((result) => result.body.id)]).size, 4);

    const fresh = await connectDatabase({ uri });
    try {
      const stored = await fresh.collection(names.bookings).findOne({ id: first.body.id });
      assert.equal(stored.listingId, 1);
      assert.equal(stored.startDate, "2031-01-01");
      assert.ok(stored.updatedAt instanceof Date);
    } finally { await fresh.close(); }
  });

  it("validates before writing and keeps bookings private to their two people", async () => {
    const before = await Booking.countDocuments();
    assert.equal((await request({ startDate: "2031-03-05", endDate: "2031-03-01" })).status, 400);
    assert.equal((await request({ startDate: "2031-02-30", endDate: "2031-03-01" })).status, 400);
    assert.equal((await request({ startDate: "2031-03-01", endDate: "2031-03-02" }, "owner-1")).status, 400);
    assert.equal((await api("POST", "", { listingId: "1", startDate: "2031-03-01", endDate: "2031-03-02" })).status, 400);
    assert.equal((await request({ startDate: "2031-03-01", endDate: "2031-03-02" }, "student-2", 999)).status, 404);
    assert.equal(await Booking.countDocuments(), before);

    const { body } = await request({ startDate: "2031-03-01", endDate: "2031-03-02" });
    assert.equal((await api("GET", `/${body.id}`)).status, 200);
    assert.equal((await api("GET", `/${body.id}`, undefined, "owner-1")).status, 200);
    assert.equal((await api("GET", `/${body.id}`, undefined, "student-3")).status, 403);
    assert.equal((await api("GET", "/abc")).status, 404);
    assert.equal((await api("PATCH", `/${body.id}/status`, { status: "confirmed" }, "student-2")).status, 403);
    const waiting = await api("GET", "/requests", undefined, "owner-1");
    assert.ok(waiting.body.some((rental) => rental.id === body.id));
    assert.deepEqual((await api("GET", "/requests", undefined, "student-3")).body, []);
  });

  it("lets exactly one of two competing decisions win", async () => {
    const { body } = await request({ startDate: "2031-04-01", endDate: "2031-04-03" });
    const results = await Promise.all([
      api("PATCH", `/${body.id}/status`, { status: "confirmed" }, "owner-1"),
      api("PATCH", `/${body.id}/status`, { status: "declined" }, "owner-1"),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
    const winner = results.find((result) => result.status === 200).body.status;
    assert.equal((await Booking.findOne({ id: body.id }).lean()).status, winner);
  });

  it("never confirms two overlapping bookings for the same listing", async () => {
    const first = await request({ startDate: "2031-05-01", endDate: "2031-05-05" });
    const second = await request({ startDate: "2031-05-03", endDate: "2031-05-07" }, "student-3");
    const results = await Promise.all([first, second].map(({ body }) =>
      api("PATCH", `/${body.id}/status`, { status: "confirmed" }, "owner-1")));
    assert.ok(results.filter((result) => result.status === 200).length <= 1);
    assert.equal(await Booking.countDocuments({ listingId: 1, status: "confirmed", startDate: { $lt: "2031-05-07" },
      endDate: { $gt: "2031-05-01" } }) <= 1, true);

    // Once one is confirmed, overlapping requests are refused; adjacent dates are fine.
    const confirmed = results.find((result) => result.status === 200)
      ?? await api("PATCH", `/${first.body.id}/status`, { status: "confirmed" }, "owner-1");
    const { startDate, endDate } = confirmed.body;
    assert.equal((await request({ startDate, endDate }, "student-3")).status, 409);
    assert.equal((await request({ startDate: endDate, endDate: "2031-05-20" }, "student-3")).status, 201);
  });

  // #208: extensions, decisions and cancellations are stored with the same
  // conditional updates. Pickup still lives in the shared store until #209, so
  // the active booking is set up directly in the collection.
  async function activeBooking(startDate, endDate) {
    const { body } = await request({ startDate, endDate });
    await Booking.updateOne({ id: body.id }, { $set: { status: "active" } });
    return body;
  }

  it("stores an extension request and the owner's approval", async () => {
    const booking = await activeBooking("2031-07-01", "2031-07-03");
    assert.equal((await api("POST", `/${booking.id}/extensions`, { newEndDate: "2031-07-05" }, "owner-1")).status, 403);
    const asked = await api("POST", `/${booking.id}/extensions`, { newEndDate: "2031-07-05" });
    assert.equal(asked.status, 201);
    assert.equal(asked.body.extensionSequence, 1);
    assert.deepEqual(asked.body.extensionRequest, { newEndDate: "2031-07-05", status: "pending" });
    assert.ok((await api("GET", "/extension-requests", undefined, "owner-1")).body.some((rental) => rental.id === booking.id));
    assert.equal((await api("POST", `/${booking.id}/extensions`, { newEndDate: "2031-07-06" })).status, 409);

    assert.equal((await api("PATCH", `/${booking.id}/extensions`, { approve: true })).status, 403);
    const results = await Promise.all([true, false].map((approve) =>
      api("PATCH", `/${booking.id}/extensions`, { approve }, "owner-1")));
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);

    const fresh = await connectDatabase({ uri });
    try {
      const stored = await fresh.collection(names.bookings).findOne({ id: booking.id });
      const winner = results.find((result) => result.status === 200).body;
      assert.equal(stored.status, "active");
      assert.equal(stored.extensionSequence, 1);
      assert.equal(stored.extensionRequest.status, winner.extensionRequest.status);
      assert.equal(stored.endDate, winner.extensionRequest.status === "approved" ? "2031-07-05" : "2031-07-03");
      assert.equal(stored.totalPrice, winner.extensionRequest.status === "approved" ? 20 : 10);
    } finally { await fresh.close(); }
  });

  it("refuses extra days that someone else has booked", async () => {
    const booking = await activeBooking("2031-08-01", "2031-08-03");
    const next = await request({ startDate: "2031-08-05", endDate: "2031-08-07" }, "student-3");
    assert.equal((await api("PATCH", `/${next.body.id}/status`, { status: "confirmed" }, "owner-1")).status, 200);
    assert.equal((await api("POST", `/${booking.id}/extensions`, { newEndDate: "2031-08-06" })).status, 409);
    assert.equal((await api("POST", `/${booking.id}/extensions`, { newEndDate: "2031-08-05" })).status, 201);
    assert.equal((await Booking.findOne({ id: booking.id }).lean()).status, "extension_requested");
  });

  it("stores cancellations and refuses ones the rules don't allow", async () => {
    const withdrawn = await request({ startDate: "2031-09-01", endDate: "2031-09-02" });
    assert.equal((await api("POST", `/${withdrawn.body.id}/cancel`, undefined, "owner-1")).status, 409);
    assert.equal((await api("POST", `/${withdrawn.body.id}/cancel`, undefined, "student-3")).status, 403);
    assert.equal((await api("POST", `/${withdrawn.body.id}/cancel`)).body.status, "cancelled");
    assert.equal((await api("POST", `/${withdrawn.body.id}/cancel`)).status, 409);

    const confirmed = await request({ startDate: "2031-09-05", endDate: "2031-09-06" });
    await api("PATCH", `/${confirmed.body.id}/status`, { status: "confirmed" }, "owner-1");
    const both = await Promise.all([api("POST", `/${confirmed.body.id}/cancel`, undefined, "owner-1"),
      api("POST", `/${confirmed.body.id}/cancel`)]);
    assert.deepEqual(both.map((result) => result.status).sort(), [200, 409]);
    assert.equal((await Booking.findOne({ id: confirmed.body.id }).lean()).status, "cancelled");
    // A cancelled booking frees its dates.
    assert.equal((await request({ startDate: "2031-09-05", endDate: "2031-09-06" }, "student-3")).status, 201);
  });

  // #208 review: a delayed decision from an earlier extension cycle must not
  // change a newer one (reproduced by Hassan on the previous head).
  it("refuses a delayed decision from an earlier extension cycle", async () => {
    const booking = await activeBooking("2031-10-01", "2031-10-03");
    await api("POST", `/${booking.id}/extensions`, { newEndDate: "2031-10-05" });
    // The owner's approval of cycle 1 is held; meanwhile cycle 1 is declined
    // and the borrower asks for cycle 2. Raw collection writes skip the hook.
    const secondCycle = {
      status: "extension_requested", extensionSequence: 2,
      extensionRequest: { newEndDate: "2031-10-07", status: "pending" },
    };
    beforeNextUpdate(() => Booking.collection.updateOne({ id: booking.id }, { $set: secondCycle }));
    const stale = await api("PATCH", `/${booking.id}/extensions`, { approve: true }, "owner-1");
    assert.equal(stale.status, 409);
    const stored = await Booking.findOne({ id: booking.id }).lean();
    assert.equal(stored.extensionSequence, 2);
    assert.equal(stored.status, "extension_requested");
    assert.deepEqual(stored.extensionRequest, secondCycle.extensionRequest);
    assert.equal(stored.endDate, "2031-10-03");
    assert.equal(stored.totalPrice, 10);

    // The current cycle can still be answered.
    const approved = await api("PATCH", `/${booking.id}/extensions`, { approve: true }, "owner-1");
    assert.equal(approved.status, 200);
    assert.equal(approved.body.endDate, "2031-10-07");
    assert.equal(approved.body.totalPrice, 30);
  });

  it("refuses an extension request built from a stale copy", async () => {
    const booking = await activeBooking("2031-11-01", "2031-11-03");
    // Request read at cycle 0; meanwhile cycle 1 is asked and declined.
    const declined = { extensionSequence: 1, extensionRequest: { newEndDate: "2031-11-08", status: "declined" } };
    beforeNextUpdate(() => Booking.collection.updateOne({ id: booking.id }, { $set: declined }));
    assert.equal((await api("POST", `/${booking.id}/extensions`, { newEndDate: "2031-11-05" })).status, 409);
    assert.deepEqual((await Booking.findOne({ id: booking.id }).lean()).extensionRequest, declined.extensionRequest);
  });

  // #208 review (Hassan): A is active Dec 1-3 and asks to extend to Dec 5; B
  // asks for Dec 4-5. All changes go through the API; only timing is controlled.
  async function extensionAgainstRequest(month) {
    const a = await activeBooking(`2032-${month}-01`, `2032-${month}-03`);
    assert.equal((await api("POST", `/${a.id}/extensions`, { newEndDate: `2032-${month}-05` })).status, 201);
    const b = await request({ startDate: `2032-${month}-04`, endDate: `2032-${month}-05` }, "student-3");
    assert.equal(b.status, 201);
    return { a, b: b.body };
  }

  async function assertNoOverlaps() {
    const holding = await Booking.find({ listingId: 1, status: { $in: ["confirmed", "active", "extension_requested"] } }).lean();
    for (const first of holding) {
      for (const second of holding) {
        if (first.id < second.id) {
          assert.ok(!(first.startDate < second.endDate && second.startDate < first.endDate),
            `bookings ${first.id} and ${second.id} overlap`);
        }
      }
    }
  }

  it("never saves an approval whose extra days were confirmed for someone else meanwhile", async () => {
    const { a, b } = await extensionAgainstRequest("01");
    // Between A's approval check and its write, B is confirmed and A's borrower
    // asks for the next extension.
    let confirmB;
    let nextRequest;
    beforeNextUpdate(async () => {
      confirmB = api("PATCH", `/${b.id}/status`, { status: "confirmed" }, "owner-1");
      nextRequest = api("POST", `/${a.id}/extensions`, { newEndDate: "2032-01-07" });
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    const approveA = await api("PATCH", `/${a.id}/extensions`, { approve: true }, "owner-1");
    const [confirmed, next] = await Promise.all([confirmB, nextRequest]);

    assert.equal(approveA.status, 200);
    assert.equal(confirmed.status, 409);
    assert.equal(next.status, 409);
    const stored = await Booking.findOne({ id: a.id }).lean();
    assert.equal(stored.endDate, "2032-01-05");
    assert.equal(stored.totalPrice, 20);
    assert.equal((await Booking.findOne({ id: b.id }).lean()).status, "requested");
    await assertNoOverlaps();
  });

  it("refuses the approval, with nothing saved, when the other booking is confirmed first", async () => {
    const { a, b } = await extensionAgainstRequest("02");
    let approveA;
    beforeNextUpdate(async () => {
      approveA = api("PATCH", `/${a.id}/extensions`, { approve: true }, "owner-1");
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    assert.equal((await api("PATCH", `/${b.id}/status`, { status: "confirmed" }, "owner-1")).status, 200);
    assert.equal((await approveA).status, 409);
    const stored = await Booking.findOne({ id: a.id }).lean();
    assert.equal(stored.status, "extension_requested");
    assert.equal(stored.endDate, "2032-02-03");
    assert.equal(stored.totalPrice, 10);
    assert.equal(stored.extensionRequest.status, "pending");
    // Nothing was saved, so the borrower can't build a new cycle on it.
    assert.equal((await api("POST", `/${a.id}/extensions`, { newEndDate: "2032-02-07" })).status, 409);
    await assertNoOverlaps();
  });

  it("lets only one side win when the approval and the confirmation race freely", async () => {
    for (const month of ["03", "04", "05"]) {
      const { a, b } = await extensionAgainstRequest(month);
      const results = await Promise.all([
        api("PATCH", `/${a.id}/extensions`, { approve: true }, "owner-1"),
        api("PATCH", `/${b.id}/status`, { status: "confirmed" }, "owner-1"),
      ]);
      assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
      await assertNoOverlaps();
    }
  });
});
