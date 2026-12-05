import { afterEach, beforeEach, describe, it } from "mocha";
import { expect } from "chai";
import { createTestApp as createApp, fixtureToken } from "./helpers/app.js";
import { createFakeDatabase } from "./helpers/fakeBookingDatabase.js";
import { BLOCKING_STATUSES, mockBookings } from "../routes/bookings.js";
import { mockData } from "./fixtures.js";
import { startTestServer } from "./helpers/server.js";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// #208 review. Extension requests and decisions are fenced on the extension cycle
// (extensionSequence) they were made for, and confirming a request or approving
// an extension checks for an overlap and writes in one step per listing, so a
// failed approval is never saved. These run the database code path against an
// in-memory stand-in whose queries interleave like real ones.
describe("Booking changes on the database path (#208)", () => {
  let database;
  let Booking;
  let server;
  const tokens = {};
  const stored = (id = 10) => Booking.rows.find((row) => row.id === id);

  // Lamp (listing 1, 5/day) borrowed 2030-01-01 to 2030-01-03 for 10.
  const booking = (changes = {}) => ({
    id: 10, listingId: 1, ownerId: "owner-1", borrowerId: "student-2",
    startDate: "2030-01-01", endDate: "2030-01-03", status: "active",
    terms: { pricePerDay: 5, rentalTerms: "Return clean.", message: "" },
    totalPrice: 10, createdAt: "2029-12-20", extensionRequest: null, ...changes,
  });
  const pendingExtension = (newEndDate = "2030-01-05", extensionSequence = 1) => ({
    status: "extension_requested", extensionSequence, extensionRequest: { newEndDate, status: "pending" },
  });
  // State after cycle 1 (2030-01-05) was declined and cycle 2 (2030-01-07) asked.
  const secondCycle = pendingExtension("2030-01-07", 2);

  // No two date-holding bookings of the same listing overlap.
  function expectNoOverlaps() {
    const holding = Booking.rows.filter((row) => BLOCKING_STATUSES.includes(row.status));
    for (const a of holding) {
      for (const b of holding) {
        if (a.id < b.id && a.listingId === b.listingId) {
          expect(a.startDate < b.endDate && b.startDate < a.endDate, `bookings ${a.id} and ${b.id} overlap`).to.equal(false);
        }
      }
    }
  }

  beforeEach(async () => {
    const data = mockData();
    data.users.push({ id: "student-3", name: "Third student" });
    database = createFakeDatabase();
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
    const response = await fetch(`${server.baseUrl}/api/bookings${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  describe("extension cycles", () => {
    it("runs consecutive cycles normally: decline, ask again, approve", async () => {
      Booking.rows.push(booking());
      expect((await api("POST", "/10/extensions", { newEndDate: "2030-01-05" }, "student-2")).body.extensionSequence).to.equal(1);
      expect((await api("PATCH", "/10/extensions", { approve: false }, "owner-1")).body.status).to.equal("active");
      expect((await api("POST", "/10/extensions", { newEndDate: "2030-01-07" }, "student-2")).body.extensionSequence).to.equal(2);
      expect((await api("PATCH", "/10/extensions", { approve: true }, "owner-1")).status).to.equal(200);
      expect(stored()).to.deep.include({ status: "active", endDate: "2030-01-07", totalPrice: 30, extensionSequence: 2 });
    });

    it("refuses a delayed approval of an earlier cycle without touching the newer request", async () => {
      Booking.rows.push(booking(pendingExtension()));
      // The approval of cycle 1 is read, then held while cycle 1 is declined
      // elsewhere and the borrower asks for cycle 2.
      Booking.beforeNextUpdate(() => Object.assign(stored(), secondCycle));
      const { status, body } = await api("PATCH", "/10/extensions", { approve: true }, "owner-1");
      expect(status).to.equal(409);
      expect(body.error).to.equal("There is no pending extension request.");
      expect(stored()).to.deep.include({ ...secondCycle, endDate: "2030-01-03", totalPrice: 10 });
    });

    it("refuses a delayed decline of an earlier cycle too", async () => {
      Booking.rows.push(booking(pendingExtension()));
      Booking.beforeNextUpdate(() => Object.assign(stored(), secondCycle));
      expect((await api("PATCH", "/10/extensions", { approve: false }, "owner-1")).status).to.equal(409);
      expect(stored()).to.deep.include(secondCycle);
    });

    it("refuses an extension request built from a stale copy of the booking", async () => {
      Booking.rows.push(booking());
      // Read at cycle 0; meanwhile cycle 1 (2030-01-07) is asked and declined.
      const moved = { extensionSequence: 1, extensionRequest: { newEndDate: "2030-01-07", status: "declined" } };
      Booking.beforeNextUpdate(() => Object.assign(stored(), moved));
      expect((await api("POST", "/10/extensions", { newEndDate: "2030-01-05" }, "student-2")).status).to.equal(409);
      expect(stored()).to.deep.include({ ...moved, status: "active", endDate: "2030-01-03" });
    });

    it("refuses a request built before an approval moved the return date", async () => {
      Booking.rows.push(booking({ extensionSequence: 1, extensionRequest: { newEndDate: "2030-01-05", status: "declined" } }));
      // Read before cycle 2 (2030-01-04) was asked and approved; same status and
      // the cycle count alone would otherwise let the stale request through.
      Booking.beforeNextUpdate(() => Object.assign(stored(), {
        extensionSequence: 2, endDate: "2030-01-04", totalPrice: 15,
        extensionRequest: { newEndDate: "2030-01-04", status: "approved" },
      }));
      expect((await api("POST", "/10/extensions", { newEndDate: "2030-01-06" }, "student-2")).status).to.equal(409);
      expect(stored()).to.deep.include({ extensionSequence: 2, endDate: "2030-01-04", totalPrice: 15 });
    });
  });

  describe("overlap checks and writes are one step per listing", () => {
    // Hassan's interleaving: A (active Jan 1-3) asks to extend to Jan 5 and B
    // asks for Jan 4-5. The owner approves A; while that approval is between its
    // check and its write, B is confirmed, and then A's borrower asks for Jan 7.
    it("never saves an approval whose extra days were confirmed for someone else meanwhile", async () => {
      Booking.rows.push(booking(pendingExtension()), booking({
        id: 11, borrowerId: "student-3", startDate: "2030-01-04", endDate: "2030-01-05", status: "requested", totalPrice: 5,
      }));
      let confirmB;
      let nextRequest;
      Booking.beforeNextUpdate(async () => {
        confirmB = api("PATCH", "/11/status", { status: "confirmed" }, "owner-1");
        nextRequest = api("POST", "/10/extensions", { newEndDate: "2030-01-07" }, "student-2");
        await wait(30); // Give B and the next request every chance to get in.
      });

      const approveA = await api("PATCH", "/10/extensions", { approve: true }, "owner-1");
      const [b, next] = await Promise.all([confirmB, nextRequest]);

      // A's approval held the listing, so it went first; B then saw A's new dates.
      expect(approveA.status).to.equal(200);
      expect(b.status).to.equal(409);
      expect(stored(11).status).to.equal("requested");
      // The borrower's next request couldn't act on the approval while it was
      // still being checked; once it's committed, asking again works.
      expect(next.status).to.equal(409);
      expect(stored()).to.deep.include({ status: "active", endDate: "2030-01-05", totalPrice: 20, extensionSequence: 1 });
      expect((await api("POST", "/10/extensions", { newEndDate: "2030-01-07" }, "student-2")).status).to.equal(201);
      expect(stored()).to.deep.include({ status: "extension_requested", endDate: "2030-01-05", extensionSequence: 2 });
      expectNoOverlaps();
    });

    it("refuses the approval, with nothing saved, when the other booking was confirmed first", async () => {
      Booking.rows.push(booking(pendingExtension()), booking({
        id: 11, borrowerId: "student-3", startDate: "2030-01-04", endDate: "2030-01-05", status: "requested", totalPrice: 5,
      }));
      let approveA;
      Booking.beforeNextUpdate(async () => {
        approveA = api("PATCH", "/10/extensions", { approve: true }, "owner-1");
        await wait(30);
      });
      expect((await api("PATCH", "/11/status", { status: "confirmed" }, "owner-1")).status).to.equal(200);
      const a = await approveA;
      expect(a.status).to.equal(409);
      expect(a.body.error).to.equal("The item is booked by someone else for those extra days.");
      expect(stored()).to.deep.include({ ...pendingExtension(), endDate: "2030-01-03", totalPrice: 10 });
      // A failed approval leaves nothing for a later request to act on.
      expect((await api("POST", "/10/extensions", { newEndDate: "2030-01-07" }, "student-2")).status).to.equal(409);
      expectNoOverlaps();
    });

    it("lets only one of many simultaneous overlapping confirmations and approvals through", async () => {
      Booking.rows.push(booking(pendingExtension("2030-01-09")));
      for (const id of [11, 12, 13]) {
        Booking.rows.push(booking({
          id, borrowerId: "student-3", status: "requested", totalPrice: 5,
          startDate: `2030-01-0${id - 7}`, endDate: `2030-01-0${id - 6}`,
        }));
      }
      const results = await Promise.all([
        api("PATCH", "/10/extensions", { approve: true }, "owner-1"),
        ...[11, 12, 13].map((id) => api("PATCH", `/${id}/status`, { status: "confirmed" }, "owner-1")),
      ]);
      // Bookings 11-13 don't overlap each other, only the extension (Jan 3-9).
      const accepted = results.filter((result) => result.status === 200).length;
      expect(accepted === 1 || (accepted === 3 && results[0].status === 409)).to.equal(true);
      expectNoOverlaps();
    });

    it("bumps the listing's lock for confirmations and approvals only", async () => {
      const { BookingLock } = database.models;
      Booking.rows.push(booking(pendingExtension()), booking({
        id: 11, borrowerId: "student-3", startDate: "2030-02-01", endDate: "2030-02-02", status: "requested", totalPrice: 5,
      }), booking({
        id: 12, borrowerId: "student-3", startDate: "2030-03-01", endDate: "2030-03-02", status: "requested", totalPrice: 5,
      }));
      await api("PATCH", "/12/status", { status: "declined" }, "owner-1");
      await api("POST", "/12/cancel", undefined, "student-3");
      expect(BookingLock.bumps).to.equal(0);
      await api("PATCH", "/11/status", { status: "confirmed" }, "owner-1");
      await api("PATCH", "/10/extensions", { approve: true }, "owner-1");
      expect(BookingLock.bumps).to.equal(2);
    });
  });
});

describe("mock booking store transitions (#208)", () => {
  // Hassan's #236 note: two confirmations run straight through holdingDates()
  // with Promise.all, on separate store instances over the same fixture data.
  it("serializes overlapping confirmations on fixture stores too", async () => {
    const requested = (id, startDate, endDate) => ({
      id, listingId: 1, ownerId: "owner-1", borrowerId: "student-2", startDate, endDate, status: "requested",
    });
    const data = { listings: [], rentals: [requested(1, "2030-01-01", "2030-01-05"), requested(2, "2030-01-03", "2030-01-07")] };
    const confirm = (id) => mockBookings(data).holdingDates(1, async (store) => {
      const current = await store.find(id);
      const dates = { listingId: 1, startDate: current.startDate, endDate: current.endDate, excludeId: id };
      if (await store.hasOverlap(dates)) return "taken";
      await store.transition(current, "requested", { status: "confirmed" });
      return "confirmed";
    });
    expect((await Promise.all([confirm(1), confirm(2)])).sort()).to.deep.equal(["confirmed", "taken"]);
    expect(data.rentals.filter((rental) => rental.status === "confirmed")).to.have.length(1);
    // A failed piece of work doesn't block the listing.
    await mockBookings(data).holdingDates(1, async () => { throw new Error("boom"); }).catch(() => {});
    expect(await mockBookings(data).holdingDates(1, async () => "next")).to.equal("next");
  });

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
