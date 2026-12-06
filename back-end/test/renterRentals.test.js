import { describe, it } from "mocha";
import { expect } from "chai";
import express from "express";
import { createRenterDashboardRouter } from "../routes/renterDashboard.js";
import { startTestServer } from "./helpers/server.js";

const booking = (id, borrowerId, listingId) => ({
  id, listingId, ownerId: "owner-1", borrowerId, startDate: "2031-01-01", endDate: "2031-01-03", status: "requested",
});

// Fake models: no connection, so nothing here can reach a database.
function fakeDatabase(bookings, listings) {
  const queries = [];
  const Booking = { find: (filter) => {
    queries.push(["Booking", filter]);
    return { sort: async () => bookings.filter((item) => item.borrowerId === filter.borrowerId).map((item) => ({ toJSON: () => item })) };
  } };
  const Listing = { find: (filter) => {
    queries.push(["Listing", filter]);
    return { select: () => ({ lean: async () => listings.filter((item) => filter.id.$in.includes(item.id)) }) };
  } };
  return { queries, models: { Booking, Listing } };
}

async function rentalsFor(app, userId) {
  app.use((request, _response, next) => { request.currentUserId = userId; request.authenticatedUserId = userId; next(); });
  app.use("/api", createRenterDashboardRouter());
  const server = await startTestServer(app);
  try {
    const response = await fetch(`${server.baseUrl}/api/rentals/mine`);
    return { status: response.status, body: await response.json() };
  } finally { await server.close(); }
}

describe("Renter bookings from MongoDB (#215)", () => {
  it("lists the renter's stored bookings with listing titles, ignoring the mock store", async () => {
    const database = fakeDatabase(
      [booking(1, "student-2", 5), booking(2, "student-3", 5), booking(3, "student-2", 99)],
      [{ id: 5, title: "Projector" }],
    );
    const app = express();
    app.locals.database = database;
    app.locals.mockDataStore = { load: async () => { throw new Error("fixtures must not load"); } };

    const { status, body } = await rentalsFor(app, "student-2");

    expect(status).to.equal(200);
    expect(body.map((item) => [item.id, item.listingTitle])).to.deep.equal([[1, "Projector"], [3, "Listing unavailable"]]);
    expect(database.queries).to.deep.equal([
      ["Booking", { borrowerId: "student-2" }],
      ["Listing", { id: { $in: [5, 99] } }],
    ]);
  });

  it("returns an empty list without querying listings when the renter has no bookings", async () => {
    const database = fakeDatabase([booking(2, "student-3", 5)], []);
    const app = express();
    app.locals.database = database;
    app.locals.mockDataStore = { load: async () => { throw new Error("fixtures must not load"); } };

    const { body } = await rentalsFor(app, "student-2");

    expect(body).to.deep.equal([]);
    expect(database.queries.map(([name]) => name)).to.deep.equal(["Booking"]);
  });
});
