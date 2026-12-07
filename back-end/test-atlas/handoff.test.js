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

// Pickup and return records (#209) against an isolated set of Atlas collections.
// Bookings are requested and confirmed through the API, then handed over.
describe("Atlas pickup and return persistence (#209, explicit opt-in)", function () {
  this.timeout(60000);
  const prefix = `test209_${randomUUID().replaceAll("-", "")}`;
  const names = {
    users: `${prefix}_users`, bookings: `${prefix}_bookings`, counters: `${prefix}_counters`, locks: `${prefix}_locks`,
  };
  const data = mockData();
  data.users.push({ id: "student-3", name: "Third student" });
  const created = [];
  const people = ["owner-1", "student-2", "student-3"];
  const tokens = {};
  let uri;
  let connection;
  let Booking;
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
    const User = connection.model("User209", userSchema, names.users);
    Booking = connection.model("Booking209", bookingSchema, names.bookings);
    const Counter = connection.model("Counter209", counterSchema, names.counters);
    const BookingLock = connection.model("BookingLock209", bookingLockSchema, names.locks);
    await Promise.all([User.init(), Booking.init(), Counter.init(), BookingLock.init()]);
    await reserveIds(Counter, "booking", 0);
    for (const id of people) {
      await User.create({ id, kind: "demo", name: id, displayName: id, campusArea: "", emailVerified: false });
    }
    const app = createApp({
      database: { connection, models: { User, Booking, BookingLock }, allocateId: createIdAllocator(Counter) },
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
          if (error.code !== 26) throw new Error("Could not remove the isolated handoff test collections.");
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

  // A confirmed booking of owner-1's lamp for student-2, in its own month.
  async function confirmedBooking() {
    nextMonth += 1;
    const month = String(nextMonth).padStart(2, "0");
    const requested = await api("POST", "/bookings",
      { listingId: 1, startDate: `2033-${month}-01`, endDate: `2033-${month}-03` }, "student-2");
    assert.equal(requested.status, 201);
    assert.equal((await api("PATCH", `/bookings/${requested.body.id}/status`, { status: "confirmed" }, "owner-1")).status, 200);
    return requested.body.id;
  }

  const stored = async (id) => {
    const fresh = await connectDatabase({ uri });
    try {
      return await fresh.collection(names.bookings).findOne({ id });
    } finally { await fresh.close(); }
  };

  it("saves each check with its status change and keeps them after a reconnect", async () => {
    const id = await confirmedBooking();
    const pickup = await api("POST", `/handoff/${id}/pickup`,
      { condition: "Minor wear", accessoriesComplete: true, notes: "  Charger included  " }, "student-2");
    assert.equal(pickup.status, 200);
    assert.equal(pickup.body.status, "active");
    for (const key of ["_id", "__v", "updatedAt", "sourceOfferId"]) assert.equal(Object.hasOwn(pickup.body, key), false);

    const returned = await api("POST", `/handoff/${id}/return`, { condition: "As described" }, "owner-1");
    assert.equal(returned.status, 200);

    const booking = await stored(id);
    assert.equal(booking.status, "completed");
    assert.deepEqual(
      { ...booking.pickupCheck, confirmedAt: undefined },
      { condition: "Minor wear", accessoriesComplete: true, notes: "Charger included", confirmedBy: "student-2", confirmedAt: undefined },
    );
    assert.equal(booking.returnCheck.confirmedBy, "owner-1");
    assert.equal(booking.returnCheck.accessoriesComplete, false);
    assert.ok(!Number.isNaN(Date.parse(booking.pickupCheck.confirmedAt)));
    assert.ok(booking.returnCheck.confirmedAt >= booking.pickupCheck.confirmedAt);
    assert.equal((await api("GET", `/handoff/${id}`, undefined, "student-2")).body.status, "completed");
  });

  it("refuses the wrong person, outsiders and invalid checks without writing", async () => {
    const id = await confirmedBooking();
    assert.equal((await api("POST", `/handoff/${id}/pickup`, { condition: "As described" }, "owner-1")).status, 403);
    assert.equal((await api("POST", `/handoff/${id}/pickup`, { condition: "As described" }, "student-3")).status, 403);
    assert.equal((await api("GET", `/handoff/${id}`, undefined, "student-3")).status, 403);
    assert.equal((await api("GET", "/handoff/abc", undefined, "owner-1")).status, 404);
    for (const body of [{ condition: "Fine" }, { condition: "As described", accessoriesComplete: "yes" },
      { condition: "As described", notes: "x".repeat(1001) }]) {
      assert.equal((await api("POST", `/handoff/${id}/pickup`, body, "student-2")).status, 400);
    }
    assert.equal((await api("POST", `/handoff/${id}/return`, { condition: "As described" }, "owner-1")).status, 409);
    const booking = await stored(id);
    assert.equal(booking.status, "confirmed");
    assert.equal(booking.pickupCheck, undefined);
    assert.equal(booking.returnCheck, undefined);
  });

  it("saves only one of two simultaneous pickups and refuses repeats", async () => {
    const id = await confirmedBooking();
    const results = await Promise.all(["As described", "Damaged"].map((condition) =>
      api("POST", `/handoff/${id}/pickup`, { condition }, "student-2")));
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
    const winner = results.find((result) => result.status === 200).body.pickupCheck.condition;
    assert.equal((await stored(id)).pickupCheck.condition, winner);

    const returns = await Promise.all(["As described", "Damaged"].map((condition) =>
      api("POST", `/handoff/${id}/return`, { condition }, "owner-1")));
    assert.deepEqual(returns.map((result) => result.status).sort(), [200, 409]);
    assert.equal((await api("POST", `/handoff/${id}/return`, { condition: "Damaged" }, "owner-1")).status, 409);
    assert.equal((await stored(id)).status, "completed");
  });

  it("doesn't let a cancellation and a pickup both win", async () => {
    const id = await confirmedBooking();
    const [pickup, cancel] = await Promise.all([
      api("POST", `/handoff/${id}/pickup`, { condition: "As described" }, "student-2"),
      api("POST", `/bookings/${id}/cancel`, undefined, "owner-1"),
    ]);
    assert.deepEqual([pickup.status, cancel.status].sort(), [200, 409]);
    const booking = await stored(id);
    if (pickup.status === 200) {
      assert.equal(booking.status, "active");
      assert.ok(booking.pickupCheck);
    } else {
      assert.equal(booking.status, "cancelled");
      assert.equal(booking.pickupCheck, undefined);
    }
  });
});
