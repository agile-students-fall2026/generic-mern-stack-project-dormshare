import { afterEach, beforeEach, describe, it } from "mocha";
import { expect } from "chai";
import { createTestApp as createApp, fixtureToken } from "./helpers/app.js";
import { mockData } from "./fixtures.js";
import { startTestServer } from "./helpers/server.js";

const booking = (fields) => ({
  listingId: 5, ownerId: "owner-1", borrowerId: "student-2", startDate: "2031-01-01", endDate: "2031-01-03",
  status: "requested", extensionRequest: null, createdAt: "2030-12-20", ...fields,
});

// Fake models, so the database path runs with no connection.
function fakeModels({ bookings, listings }) {
  const queries = [];
  return { queries, models: {
    Booking: { find: (filter) => {
      queries.push(["Booking", filter]);
      const userId = filter.$or[0].ownerId;
      return { sort: async () => bookings
        .filter((item) => item.ownerId === userId || item.borrowerId === userId)
        .map((item) => ({ toJSON: () => item })) };
    } },
    Listing: { find: (filter) => {
      queries.push(["Listing", filter]);
      return { select: () => ({ lean: async () => listings.filter((item) => filter.id.$in.includes(item.id)) }) };
    } },
  } };
}

describe("Notification events from MongoDB (#217)", () => {
  let server;
  let app;
  let fake;

  beforeEach(async () => {
    app = createApp({ store: { load: async () => mockData() } });
    fake = fakeModels({
      bookings: [booking({ id: 7 }), booking({ id: 8, ownerId: "student-3", borrowerId: "student-4" })],
      listings: [{ id: 5, title: "Projector" }],
    });
    app.locals.token = await fixtureToken(app, "owner-1");
    app.locals.database = { ...app.locals.database, models: { ...app.locals.database?.models, ...fake.models } };
    server = await startTestServer(app);
  });

  afterEach(async () => { await server?.close(); });

  const get = async () => (await fetch(`${server.baseUrl}/api/notifications`, {
    headers: { authorization: `Bearer ${app.locals.token}` },
  })).json();

  it("notifies the owner of a stored booking, with its title from the Listing model", async () => {
    const list = await get();
    const request = list.find((item) => item.id === "rental-7-requested");

    expect(request.title).to.equal("New rental request");
    expect(request.message).to.include("Projector");
    expect(request.to).to.equal("/bookings/7");
  });

  it("ignores the fixture bookings and other people's bookings once the Booking model is registered", async () => {
    const ids = (await get()).map((item) => item.id);

    expect(ids).to.not.include("rental-101-completed");
    expect(ids.some((id) => id.startsWith("rental-8-"))).to.equal(false);
  });

  it("looks up only the viewer's bookings and the listings they reference", async () => {
    await get();

    expect(fake.queries[0]).to.deep.equal(["Booking", { $or: [{ ownerId: "owner-1" }, { borrowerId: "owner-1" }] }]);
    const listingQuery = fake.queries.find(([name]) => name === "Listing")[1];
    expect(listingQuery.id.$in).to.include(5);
  });
});
