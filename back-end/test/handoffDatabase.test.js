import { afterEach, beforeEach, describe, it } from "mocha";
import { expect } from "chai";
import { createTestApp as createApp, fixtureToken } from "./helpers/app.js";
import { createFakeDatabase } from "./helpers/fakeBookingDatabase.js";
import { mockData } from "./fixtures.js";
import { startTestServer } from "./helpers/server.js";

// Pickup and return on the database path (#209), against the in-memory stand-in for
// the Booking model (real queries are covered by test-atlas/handoff.test.js).
describe("Handoff routes on the database path (#209)", () => {
  let Booking;
  let server;
  const tokens = {};
  const stored = (id = 10) => Booking.rows.find((row) => row.id === id);
  const good = { condition: "Minor wear", accessoriesComplete: true, notes: "  Charger included  " };

  const booking = (changes = {}) => ({
    id: 10, listingId: 1, ownerId: "owner-1", borrowerId: "student-2",
    startDate: "2030-01-01", endDate: "2030-01-03", status: "confirmed",
    terms: { pricePerDay: 5, rentalTerms: "Return clean.", message: "" },
    totalPrice: 10, createdAt: "2029-12-20", extensionRequest: null, ...changes,
  });

  beforeEach(async () => {
    const data = mockData();
    data.users.push({ id: "student-3", name: "Third student" });
    const database = createFakeDatabase();
    ({ Booking } = database.models);
    const app = createApp({ store: { load: async () => data } });
    app.locals.database = database;
    for (const id of ["owner-1", "student-2", "student-3"]) tokens[id] = await fixtureToken(app, id);
    server = await startTestServer(app);
  });

  afterEach(async () => {
    await server.close();
  });

  async function api(method, path, body, user) {
    const response = await fetch(`${server.baseUrl}/api/handoff${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  it("saves the pickup check with confirmed -> active, then the return with active -> completed", async () => {
    Booking.rows.push(booking());
    const pickup = await api("POST", "/10/pickup", good, "student-2");
    expect(pickup.status).to.equal(200);
    expect(stored().status).to.equal("active");
    expect(stored().pickupCheck).to.include({
      condition: "Minor wear", accessoriesComplete: true, notes: "Charger included", confirmedBy: "student-2",
    });
    expect(Date.parse(stored().pickupCheck.confirmedAt)).to.be.a("number").and.not.NaN;

    const returned = await api("POST", "/10/return", { condition: "As described" }, "owner-1");
    expect(returned.status).to.equal(200);
    expect(stored().status).to.equal("completed");
    expect(stored().returnCheck).to.include({ condition: "As described", accessoriesComplete: false, notes: "", confirmedBy: "owner-1" });
    expect(stored().pickupCheck.confirmedBy).to.equal("student-2");
    expect((await api("GET", "/10", undefined, "owner-1")).body.status).to.equal("completed");
  });

  it("only lets the borrower pick up and the owner return, and hides the booking from others", async () => {
    Booking.rows.push(booking());
    expect((await api("POST", "/10/pickup", good, "owner-1")).status).to.equal(403);
    expect((await api("POST", "/10/pickup", good, "student-3")).status).to.equal(403);
    expect((await api("GET", "/10", undefined, "student-3")).status).to.equal(403);
    expect((await api("GET", "/abc", undefined, "owner-1")).status).to.equal(404);
    expect((await api("GET", "/99", undefined, "owner-1")).status).to.equal(404);
    expect(stored()).to.not.have.property("pickupCheck");

    await api("POST", "/10/pickup", good, "student-2");
    expect((await api("POST", "/10/return", good, "student-2")).status).to.equal(403);
    expect(stored()).to.not.have.property("returnCheck");
  });

  it("validates the check before writing anything", async () => {
    Booking.rows.push(booking());
    for (const body of [
      { condition: "Fine" }, { condition: "As described", accessoriesComplete: "yes" },
      { condition: "As described", notes: 5 }, { condition: "As described", notes: "x".repeat(1001) },
    ]) {
      expect((await api("POST", "/10/pickup", body, "student-2")).status, JSON.stringify(body)).to.equal(400);
    }
    expect(stored()).to.include({ status: "confirmed" });
    expect(stored()).to.not.have.property("pickupCheck");
  });

  it("refuses repeats and steps out of order", async () => {
    Booking.rows.push(booking());
    expect((await api("POST", "/10/return", good, "owner-1")).status).to.equal(409);
    await api("POST", "/10/pickup", good, "student-2");
    const firstPickup = { ...stored().pickupCheck };
    expect((await api("POST", "/10/pickup", { condition: "Damaged" }, "student-2")).status).to.equal(409);
    await api("POST", "/10/return", good, "owner-1");
    expect((await api("POST", "/10/return", { condition: "Damaged" }, "owner-1")).status).to.equal(409);
    expect(stored().pickupCheck).to.deep.equal(firstPickup);
    expect(stored().returnCheck.condition).to.equal("Minor wear");
  });

  it("saves only one of two pickups confirmed at the same moment", async () => {
    Booking.rows.push(booking());
    const results = await Promise.all([
      api("POST", "/10/pickup", { condition: "As described" }, "student-2"),
      api("POST", "/10/pickup", { condition: "Damaged" }, "student-2"),
    ]);
    expect(results.map((result) => result.status).sort()).to.deep.equal([200, 409]);
    const winner = results.find((result) => result.status === 200).body.pickupCheck.condition;
    expect(stored().pickupCheck.condition).to.equal(winner);
  });

  it("doesn't pick up a booking that was cancelled after it was loaded", async () => {
    Booking.rows.push(booking());
    Booking.beforeNextUpdate(() => Object.assign(stored(), { status: "cancelled" }));
    const { status, body } = await api("POST", "/10/pickup", good, "student-2");
    expect(status).to.equal(409);
    expect(body.error).to.equal("A cancelled booking cannot be picked up.");
    expect(stored()).to.include({ status: "cancelled" });
    expect(stored()).to.not.have.property("pickupCheck");
  });

  it("doesn't complete a rental that moved to an extension request after it was loaded", async () => {
    Booking.rows.push(booking({ status: "active", pickupCheck: { ...good, confirmedBy: "student-2", confirmedAt: "2030-01-01T09:00:00.000Z" } }));
    Booking.beforeNextUpdate(() => Object.assign(stored(), {
      status: "extension_requested", extensionSequence: 1, extensionRequest: { newEndDate: "2030-01-05", status: "pending" },
    }));
    expect((await api("POST", "/10/return", good, "owner-1")).status).to.equal(409);
    expect(stored()).to.include({ status: "extension_requested" });
    expect(stored()).to.not.have.property("returnCheck");
  });
  it("closes a pending extension on return without changing agreed dates, price or pickup", async () => {
    const pickupCheck = { ...good, confirmedBy: "student-2", confirmedAt: "2030-01-01T09:00:00.000Z" };
    Booking.rows.push(booking({ status: "extension_requested", pickupCheck, extensionSequence: 2,
      extensionRequest: { newEndDate: "2030-01-08", status: "pending" } }));
    const returned = await api("POST", "/10/return", good, "owner-1");
    expect(returned.status).to.equal(200);
    expect(stored()).to.include({ status: "completed", endDate: "2030-01-03", totalPrice: 10, extensionSequence: 2 });
    expect(stored().pickupCheck).to.deep.equal(pickupCheck);
    expect(stored().extensionRequest).to.include({ newEndDate: "2030-01-08", status: "cancelled" });
    expect(Date.parse(stored().extensionRequest.resolvedAt)).to.not.be.NaN;
    const snapshot = structuredClone(stored());
    expect((await api("POST", "/10/return", good, "owner-1")).status).to.equal(409);
    for (const approve of [true, false]) {
      const response = await fetch(`${server.baseUrl}/api/bookings/10/extensions`, {
        method: "PATCH", headers: { authorization: `Bearer ${tokens["owner-1"]}`, "content-type": "application/json" },
        body: JSON.stringify({ approve }),
      });
      expect(response.status).to.equal(409);
    }
    expect(stored()).to.deep.equal(snapshot);
  });

  it("does not replace a newer pending extension cycle with a delayed return", async () => {
    Booking.rows.push(booking({ status: "extension_requested", extensionSequence: 1,
      pickupCheck: { ...good, confirmedBy: "student-2", confirmedAt: "2030-01-01T09:00:00.000Z" },
      extensionRequest: { newEndDate: "2030-01-05", status: "pending" } }));
    Booking.beforeNextUpdate(() => Object.assign(stored(), { extensionSequence: 2,
      extensionRequest: { newEndDate: "2030-01-08", status: "pending" } }));
    expect((await api("POST", "/10/return", good, "owner-1")).status).to.equal(409);
    expect(stored().extensionRequest).to.deep.equal({ newEndDate: "2030-01-08", status: "pending" });
    expect(stored()).to.not.have.property("returnCheck");
  });

});
