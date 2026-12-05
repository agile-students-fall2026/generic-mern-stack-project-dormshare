import { afterEach, beforeEach, describe, it } from "mocha";
import { expect } from "chai";
import { createTestApp as createApp, fixtureToken } from "./helpers/app.js";
import { createFakeBookingModel } from "./helpers/fakeBookingModel.js";
import { mockBookings } from "../routes/bookings.js";
import { mockData } from "./fixtures.js";
import { startTestServer } from "./helpers/server.js";

// #208 review: extension requests, decisions and the overlap rollback are fenced
// on the extension cycle (extensionSequence) they were made for. A delayed
// operation from an earlier cycle must get 409 and leave the newer state alone.
// These run the database code path against an in-memory Booking stand-in that
// can change the booking between a route's read and its write.
describe("Extension cycles are fenced (#208)", () => {
  let Booking;
  let server;
  const tokens = {};
  const stored = () => Booking.rows.find((row) => row.id === 10);

  // Lamp (listing 1, 5/day) borrowed 2030-01-01 to 2030-01-03 for 10.
  const activeBooking = (changes = {}) => ({
    id: 10, listingId: 1, ownerId: "owner-1", borrowerId: "student-2",
    startDate: "2030-01-01", endDate: "2030-01-03", status: "active",
    terms: { pricePerDay: 5, rentalTerms: "Return clean.", message: "" },
    totalPrice: 10, createdAt: "2029-12-20", extensionRequest: null, ...changes,
  });
  // State after cycle 1 (2030-01-05) was declined and cycle 2 (2030-01-07) asked.
  const secondCycle = {
    status: "extension_requested", extensionSequence: 2,
    extensionRequest: { newEndDate: "2030-01-07", status: "pending" },
  };

  beforeEach(async () => {
    const data = mockData();
    Booking = createFakeBookingModel();
    let lastId = 100;
    const app = createApp({ store: { load: async () => data } });
    app.locals.database = { models: { Booking }, allocateId: async () => ++lastId };
    for (const id of ["owner-1", "student-2"]) tokens[id] = await fixtureToken(app, id);
    server = await startTestServer(app);
  });

  afterEach(async () => {
    await server.close();
  });

  async function api(method, path, body, user) {
    const response = await fetch(`${server.baseUrl}/api/bookings${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  it("runs consecutive cycles normally: decline, ask again, approve", async () => {
    Booking.rows.push(activeBooking());
    expect((await api("POST", "/10/extensions", { newEndDate: "2030-01-05" }, "student-2")).body.extensionSequence).to.equal(1);
    expect((await api("PATCH", "/10/extensions", { approve: false }, "owner-1")).body.status).to.equal("active");
    expect((await api("POST", "/10/extensions", { newEndDate: "2030-01-07" }, "student-2")).body.extensionSequence).to.equal(2);
    const approved = await api("PATCH", "/10/extensions", { approve: true }, "owner-1");
    expect(approved.status).to.equal(200);
    expect(stored()).to.deep.include({ status: "active", endDate: "2030-01-07", totalPrice: 30, extensionSequence: 2 });
  });

  it("refuses a delayed approval of an earlier cycle without touching the newer request", async () => {
    Booking.rows.push(activeBooking({
      status: "extension_requested", extensionSequence: 1,
      extensionRequest: { newEndDate: "2030-01-05", status: "pending" },
    }));
    // The owner's approval of cycle 1 is read, then held while cycle 1 is
    // declined elsewhere and the borrower asks for cycle 2.
    Booking.beforeNextUpdate(() => Object.assign(stored(), secondCycle));

    const { status, body } = await api("PATCH", "/10/extensions", { approve: true }, "owner-1");
    expect(status).to.equal(409);
    expect(body.error).to.equal("There is no pending extension request.");
    expect(stored()).to.deep.include({ ...secondCycle, endDate: "2030-01-03", totalPrice: 10 });
  });

  it("refuses a delayed decline of an earlier cycle too", async () => {
    Booking.rows.push(activeBooking({
      status: "extension_requested", extensionSequence: 1,
      extensionRequest: { newEndDate: "2030-01-05", status: "pending" },
    }));
    Booking.beforeNextUpdate(() => Object.assign(stored(), secondCycle));
    expect((await api("PATCH", "/10/extensions", { approve: false }, "owner-1")).status).to.equal(409);
    expect(stored()).to.deep.include(secondCycle);
  });

  it("refuses an extension request built from a stale copy of the booking", async () => {
    Booking.rows.push(activeBooking());
    // Read at cycle 0; meanwhile cycle 1 (2030-01-07) is asked and declined.
    const moved = { extensionSequence: 1, extensionRequest: { newEndDate: "2030-01-07", status: "declined" } };
    Booking.beforeNextUpdate(() => Object.assign(stored(), moved));

    const { status } = await api("POST", "/10/extensions", { newEndDate: "2030-01-05" }, "student-2");
    expect(status).to.equal(409);
    expect(stored()).to.deep.include({ ...moved, status: "active", endDate: "2030-01-03" });
  });

  it("refuses a request built before an approval moved the return date", async () => {
    Booking.rows.push(activeBooking({
      extensionSequence: 1, extensionRequest: { newEndDate: "2030-01-05", status: "declined" },
    }));
    // Read before cycle 2 (2030-01-04) was asked and approved; same status
    // and cycle count would otherwise let the stale request through.
    Booking.beforeNextUpdate(() => Object.assign(stored(), {
      extensionSequence: 2, endDate: "2030-01-04", totalPrice: 15,
      extensionRequest: { newEndDate: "2030-01-04", status: "approved" },
    }));
    expect((await api("POST", "/10/extensions", { newEndDate: "2030-01-06" }, "student-2")).status).to.equal(409);
    expect(stored()).to.deep.include({ extensionSequence: 2, endDate: "2030-01-04", totalPrice: 15 });
  });

  it("only rolls back its own approval when the extra days turn out to be taken", async () => {
    Booking.rows.push(activeBooking({
      status: "extension_requested", extensionSequence: 1,
      extensionRequest: { newEndDate: "2030-01-05", status: "pending" },
    }));
    // While approving, someone else is confirmed for 2030-01-04 (so the
    // re-check fails) ...
    Booking.beforeNextUpdate(() => Booking.rows.push(activeBooking({
      id: 11, borrowerId: "student-3", startDate: "2030-01-04", endDate: "2030-01-06", status: "confirmed",
    })));
    // ... and before the rollback runs, that approval was already acted on:
    // the owner declined a cycle-2 request on the extended booking.
    const later = {
      status: "active", extensionSequence: 2, endDate: "2030-01-05", totalPrice: 20,
      extensionRequest: { newEndDate: "2030-01-08", status: "declined" },
    };
    Booking.beforeNextUpdate(() => Object.assign(stored(), later));

    const { status, body } = await api("PATCH", "/10/extensions", { approve: true }, "owner-1");
    expect(status).to.equal(409);
    expect(body.error).to.equal("The item is booked by someone else for those extra days.");
    expect(stored()).to.deep.include(later);
  });

  it("still rolls back an approval that nothing else has touched", async () => {
    Booking.rows.push(activeBooking({
      status: "extension_requested", extensionSequence: 1,
      extensionRequest: { newEndDate: "2030-01-05", status: "pending" },
    }));
    Booking.beforeNextUpdate(() => Booking.rows.push(activeBooking({
      id: 11, borrowerId: "student-3", startDate: "2030-01-04", endDate: "2030-01-06", status: "confirmed",
    })));
    expect((await api("PATCH", "/10/extensions", { approve: true }, "owner-1")).status).to.equal(409);
    expect(stored()).to.deep.include({
      status: "extension_requested", extensionSequence: 1, endDate: "2030-01-03", totalPrice: 10,
      extensionRequest: { newEndDate: "2030-01-05", status: "pending" },
    });
  });
});

describe("mock booking store transitions (#208)", () => {
  it("only applies when the status and every expected field still match", async () => {
    const data = { rentals: [{ id: 1, status: "extension_requested", extensionSequence: 2,
      extensionRequest: { newEndDate: "2030-01-07", status: "pending" } }], listings: [] };
    const store = mockBookings(data);
    const snapshot = { ...data.rentals[0] };
    expect(await store.transition(snapshot, "extension_requested", { status: "active" },
      { extensionSequence: 1 })).to.equal(null);
    expect(await store.transition(snapshot, "extension_requested", { status: "active" },
      { "extensionRequest.newEndDate": "2030-01-05" })).to.equal(null);
    expect(data.rentals[0].status).to.equal("extension_requested");
    // null matches a booking from before extensionSequence existed.
    expect(await store.transition({ id: 1 }, "extension_requested", { status: "active" },
      { extensionSequence: 2, "extensionRequest.status": "pending", missing: null })).to.include({ status: "active" });
  });
});
