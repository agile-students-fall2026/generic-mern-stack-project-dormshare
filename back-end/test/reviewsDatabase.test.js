import { afterEach, beforeEach, describe, it } from "mocha";
import { expect } from "chai";
import { createTestApp as createApp, fixtureToken } from "./helpers/app.js";
import { createFakeDatabase } from "./helpers/fakeBookingDatabase.js";
import { mockData } from "./fixtures.js";
import { startTestServer } from "./helpers/server.js";

// Reviews on the database path (#216), against the in-memory stand-ins for the
// Booking and Review models (real queries are covered by test-atlas/reviews.test.js).
describe("Review routes on the database path (#216)", () => {
  let Booking;
  let Review;
  let server;
  const tokens = {};
  const rating = { communicationRating: 5, itemCareRating: 4, overallRating: 4, comment: "  Smooth handoff.  " };

  const booking = (changes = {}) => ({
    id: 10, listingId: 1, ownerId: "owner-1", borrowerId: "student-2",
    startDate: "2030-01-01", endDate: "2030-01-03", status: "completed",
    terms: { pricePerDay: 5, rentalTerms: "Return clean.", message: "" },
    totalPrice: 10, createdAt: "2029-12-20", extensionRequest: null, ...changes,
  });

  beforeEach(async () => {
    const data = mockData();
    data.users.push({ id: "student-3", name: "Third student" });
    data.reviews.length = 0; // Only the database's reviews should show up.
    const database = createFakeDatabase();
    ({ Booking, Review } = database.models);
    const app = createApp({ store: { load: async () => data } });
    app.locals.database = database;
    for (const id of ["owner-1", "student-2", "student-3"]) tokens[id] = await fixtureToken(app, id);
    server = await startTestServer(app);
  });

  afterEach(async () => {
    await server.close();
  });

  async function api(method, path, body, user) {
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method,
      headers: { "content-type": "application/json", ...(user ? { authorization: `Bearer ${tokens[user]}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  it("saves one review per participant and builds reputation from the saved reviews", async () => {
    Booking.rows.push(booking());
    const borrower = await api("POST", "/reviews", { bookingId: 10, ...rating }, "student-2");
    expect(borrower.status).to.equal(201);
    expect(borrower.body).to.include({ bookingId: 10, reviewerId: "student-2", reviewedUserId: "owner-1", comment: "Smooth handoff." });
    const owner = await api("POST", "/reviews", { bookingId: "10", ...rating, overallRating: 2, comment: "" }, "owner-1");
    expect(owner.status).to.equal(201);
    expect(owner.body.reviewedUserId).to.equal("student-2");
    expect(Review.rows).to.have.length(2);

    expect((await api("GET", "/bookings/10/review", undefined, "student-2")).body.id).to.equal(borrower.body.id);
    const reputation = await api("GET", "/users/owner-1/reputation");
    expect(reputation.status).to.equal(200);
    expect(reputation.body.averageRating).to.equal(4);
    expect(reputation.body.reviews.map((item) => item.id)).to.deep.equal([borrower.body.id]);
    // Completed rentals are counted from the stored bookings.
    expect(reputation.body.user).to.deep.equal({ id: "owner-1", name: "Item owner", completedRentals: 1 });
  });

  it("refuses a second review, also when two arrive at once", async () => {
    Booking.rows.push(booking());
    const results = await Promise.all([1, 2].map(() => api("POST", "/reviews", { bookingId: 10, ...rating }, "student-2")));
    expect(results.map((result) => result.status).sort()).to.deep.equal([201, 409]);
    expect((await api("POST", "/reviews", { bookingId: 10, ...rating }, "student-2")).status).to.equal(409);
    expect(Review.rows).to.have.length(1);
  });

  it("only lets the two participants review a completed booking", async () => {
    Booking.rows.push(booking(), booking({ id: 11, status: "active" }));
    expect((await api("POST", "/reviews", { bookingId: 10, ...rating }, "student-3")).status).to.equal(403);
    expect((await api("GET", "/bookings/10/review", undefined, "student-3")).status).to.equal(403);
    expect((await api("POST", "/reviews", { bookingId: 11, ...rating }, "student-2")).status).to.equal(409);
    expect((await api("POST", "/reviews", { bookingId: 99, ...rating }, "student-2")).status).to.equal(404);
    expect((await api("POST", "/reviews", { bookingId: 10, ...rating })).status).to.equal(401);
    expect(Review.rows).to.have.length(0);
  });

  it("validates ratings and comments before writing", async () => {
    Booking.rows.push(booking());
    for (const body of [
      { ...rating, bookingId: "abc" }, { ...rating, bookingId: 10, overallRating: 6 },
      { ...rating, bookingId: 10, itemCareRating: 4.5 }, { ...rating, bookingId: 10, comment: "x".repeat(501) },
      { ...rating, bookingId: 10, comment: 5 },
    ]) {
      expect((await api("POST", "/reviews", body, "student-2")).status, JSON.stringify(body)).to.equal(400);
    }
    expect(Review.rows).to.have.length(0);
  });

  it("shows a completed rental as reviewed in notifications once the review is saved", async () => {
    Booking.rows.push(booking());
    const completed = async () => (await api("GET", "/notifications", undefined, "student-2")).body
      .find((item) => item.title === "Rental completed");
    const before = await completed();
    await api("POST", "/reviews", { bookingId: 10, ...rating }, "student-2");
    const after = await completed();
    expect(before.message).to.not.equal(after.message);
  });
});
