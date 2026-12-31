import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "mocha";
import { createTestApp, fixtureToken } from "./helpers/app.js";
import { createFakeDatabase } from "./helpers/fakeBookingDatabase.js";
import { startTestServer } from "./helpers/server.js";
import { mockData } from "./fixtures.js";

const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
const dates = { startDate: "2098-01-01", endDate: "2098-01-03" };

describe("Listing deletion on the database path", () => {
  let data, database, app, server, tokens, sessions, calls;
  beforeEach(async () => {
    data = mockData();
    database = createFakeDatabase(structuredClone(data.rentals));
    calls = [];
    sessions = new Set();
    const requireSession = (options) => {
      assert.ok(options?.session?.transaction, "operation must run in a transaction");
      sessions.add(options.session);
    };
    database.models.Listing = {
      findOne(filter, _projection, options) {
        if (options) requireSession(options);
        const promise = Promise.resolve(structuredClone(data.listings.find((row) => row.id === filter.id) ?? null));
        return { then: promise.then.bind(promise), lean: () => promise };
      },
      async deleteOne(filter, options) {
        requireSession(options);
        calls.push(["delete", filter]);
        const index = data.listings.findIndex((row) => row.id === filter.id && row.ownerId === filter.ownerId);
        if (index < 0) return { deletedCount: 0 };
        data.listings.splice(index, 1);
        return { deletedCount: 1 };
      },
    };
    const Booking = database.models.Booking;
    const find = Booking.find;
    Booking.find = (filter, _projection, options) => { requireSession(options); return find(filter); };
    Booking.updateMany = async (filter, { $set }, options) => {
      requireSession(options);
      calls.push(["history", filter]);
      for (const row of Booking.rows.filter((row) => row.listingId === filter.listingId)) Object.assign(row, $set);
    };
    const create = Booking.create;
    Booking.create = async ([fields], options) => { requireSession(options); return [await create(fields)]; };
    database.models.SavedItem = { async deleteMany(filter, options) { requireSession(options); calls.push(["saved", filter]); } };
    app = createTestApp({ store: { load: async () => data } });
    app.locals.database = database;
    tokens = Object.fromEntries(await Promise.all(["owner-1", "student-2"].map(async (id) => [id, await fixtureToken(app, id)])));
    server = await startTestServer(app);
  });
  afterEach(async () => { await server?.close(); });
  const api = async (method, path, user = "owner-1", body) => {
    const response = await fetch(`${server.baseUrl}/api${path}`, { method,
      headers: { authorization: `Bearer ${tokens[user]}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  };
  const remove = () => api("DELETE", "/listings/1");
  const request = () => api("POST", "/bookings", "student-2", { listingId: 1, ...dates });
  async function offer() {
    data.conversations[0].messages.push({ id: 20, senderId: "owner-1", type: "offer", status: "pending", totalPrice: 10, ...dates, sentAt: "2097-01-01T00:00:00Z" });
    return () => api("POST", "/conversations/1/offers/20/accept", "student-2");
  }
  // Hold the first acquired listing lock until the second operation reaches it.
  // Both HTTP requests have passed their initial reads before the winner commits.
  async function race(first, second) {
    const entered = deferred(), otherEntered = deferred(), release = deferred();
    const lock = database.models.BookingLock.updateOne;
    let count = 0;
    database.models.BookingLock.updateOne = async (...args) => {
      const turn = ++count;
      if (turn === 2) otherEntered.resolve();
      await lock(...args);
      if (turn === 1) { entered.resolve(); await release.promise; }
    };
    const firstResult = first();
    await entered.promise;
    const secondResult = second();
    await otherEntered.promise;
    release.resolve();
    return Promise.all([firstResult, secondResult]);
  }
  it("binds listing, booking history, saved cleanup and conditional deletion to one session", async () => {
    assert.equal((await remove()).status, 204);
    assert.equal(data.listings.length, 0);
    assert.equal(database.models.Booking.rows.length, 1);
    assert.equal(database.models.Booking.rows[0].listingTitle, "Desk lamp");
    assert.equal(database.models.Booking.rows[0].listingDeleted, true);
    assert.deepEqual(calls, [["history", { listingId: 1 }], ["saved", { listingId: 1 }], ["delete", { id: 1, ownerId: "owner-1" }]]);
    assert.equal(sessions.size, 1);
  });
  it("rejects a stale request when deletion wins", async () => {
    const results = await race(remove, request);
    assert.deepEqual(results.map((result) => result.status), [204, 404]);
    assert.equal(database.models.Booking.rows.length, 1);
    assert.equal(data.listings.length, 0);
  });
  it("blocks deletion when a request wins", async () => {
    const results = await race(request, remove);
    assert.deepEqual(results.map((result) => result.status), [201, 409]);
    assert.equal(data.listings.length, 1);
    assert.equal(database.models.Booking.rows.filter((row) => row.status === "requested").length, 1);
  });
  it("rejects a stale chat offer when deletion wins and keeps it pending", async () => {
    const accept = await offer();
    const results = await race(remove, accept);
    assert.deepEqual(results.map((result) => result.status), [204, 409]);
    assert.equal(data.conversations[0].messages.at(-1).status, "pending");
    assert.equal(database.models.Booking.rows.length, 1);
  });
  it("rejects new offer creation after deletion wins the shared lock", async () => {
    const before = structuredClone(data.conversations[0].messages);
    const results = await race(remove, () => api("POST", "/conversations/1/offers", "owner-1", { totalPrice: 10, ...dates }));
    assert.deepEqual(results.map((result) => result.status), [204, 409]);
    assert.equal(results[1].body.error, "This listing is no longer available.");
    assert.deepEqual(data.conversations[0].messages, before);
    assert.equal(sessions.size, 2, "both operations read the listing in their own locked session");
  });
  it("retains an offer sent before deletion takes the shared lock", async () => {
    const results = await race(() => api("POST", "/conversations/1/offers", "owner-1", { totalPrice: 10, ...dates }), remove);
    assert.deepEqual(results.map((result) => result.status), [201, 204]);
    assert.equal(data.conversations[0].messages.at(-1).status, "pending");
    assert.equal(data.listings.length, 0);
    assert.equal(sessions.size, 2);
  });
  it("blocks deletion when chat acceptance wins", async () => {
    const results = await race(await offer(), remove);
    assert.deepEqual(results.map((result) => result.status), [201, 409]);
    assert.equal(data.listings.length, 1);
    assert.equal(database.models.Booking.rows.filter((row) => row.status === "confirmed").length, 1);
  });
});
