import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "mocha";
import { loadEnvironment } from "../config.js";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { listingSchema } from "../models/listing.js";
import { userSchema } from "../models/user.js";
import { createTestApp as createApp, fixtureToken } from "../test/helpers/app.js";
import { startTestServer } from "../test/helpers/server.js";

loadEnvironment({ directory: fileURLToPath(new URL("../", import.meta.url)) });

describe("Atlas owner dashboard (#214)", function () {
  this.timeout(60000);
  const prefix = `test214_${randomUUID().replaceAll("-", "")}`;
  const collections = [];
  let connection, server, Booking, Listing, ownerToken, otherToken;

  before(async () => {
    const { bookingSchema } = await import("../models/booking.js");
    const uri = process.env.TEST_MONGODB_URI;
    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri))) {
      throw new Error("A dedicated Atlas test database is required.");
    }
    connection = await connectDatabase({ uri });

    async function model(name, schema) {
      const collection = `${prefix}_${name.toLowerCase()}`;
      await connection.createCollection(collection);
      collections.push(collection);
      const result = connection.model(name, schema, collection);
      await result.init();
      return result;
    }

    const User = await model("User214", userSchema);
    Listing = await model("Listing214", listingSchema);
    Booking = await model("Booking214", bookingSchema);

    await User.create([
      { id: "owner-1", kind: "demo", name: "Owner", displayName: "Owner" },
      { id: "student-2", kind: "demo", name: "Borrower", displayName: "Borrower" },
      { id: "student-3", kind: "demo", name: "Other", displayName: "Other" },
    ]);

    await Listing.create({
      id: 1, ownerId: "owner-1", title: "Dashboard lamp",
      category: "Study supplies", description: "Test listing",
      price: 5, image: "test.jpg", rentalTerms: "Return clean.",
      status: "published",
    });

    const base = {
      listingId: 1, ownerId: "owner-1", borrowerId: "student-2",
      startDate: "2031-01-01", endDate: "2031-01-02",
      createdAt: "2030-12-01", terms: { pricePerDay: 5 },
    };

    await Booking.create([
      { ...base, id: 1, status: "completed", totalPrice: 0.1 },
      { ...base, id: 2, status: "completed", totalPrice: 0.2 },
      { ...base, id: 3, status: "active", totalPrice: 5 },
      { ...base, id: 4, status: "extension_requested", totalPrice: 10 },
      { ...base, id: 5, status: "completed", totalPrice: 900,
        ownerId: "student-2", borrowerId: "owner-1" },
    ]);

    const app = createApp({
      database: { connection, models: { User, Listing, Booking } },
      store: { load: async () => { throw new Error("Unexpected mock read"); } },
    });
    ownerToken = await fixtureToken(app, "owner-1");
    otherToken = await fixtureToken(app, "student-3");
    server = await startTestServer(app);
  });

  after(async () => {
    try {
      await server?.close();
    } finally {
      try {
        for (const name of collections) await connection.collection(name).drop();
      } finally {
        await connection?.close();
      }
    }
  });

  async function dashboard(query = "", token = ownerToken) {
    const response = await fetch(`${server.baseUrl}/api/owner/dashboard${query}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    return { status: response.status, body: await response.json() };
  }

  it("calculates persisted owner totals independently of filters", async () => {
    const summary = { totalRentals: 4, activeRentals: 2, recordedIncome: 0.3 };
    const result = await dashboard();
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.summary, summary);
    assert.deepEqual(result.body.rentals.map((rental) => rental.id), [1, 2, 3, 4]);
    assert.equal(result.body.rentals[0].listingTitle, "Dashboard lamp");
    assert.equal(result.body.rentals[0].borrowerName, "Borrower");
    assert.equal(result.body.rentals[0]._id, undefined);
    assert.equal(result.body.rentals[0].updatedAt, undefined);

    const filtered = await dashboard("?search=LAMP&status=active");
    assert.deepEqual(filtered.body.summary, summary);
    assert.deepEqual(filtered.body.rentals.map((rental) => rental.id), [3]);

    assert.deepEqual((await dashboard("?search=no-match")).body,
      { summary, rentals: [] });
  });

  it("isolates owners, validates filters and requires authentication", async () => {
    assert.deepEqual((await dashboard("", otherToken)).body, {
      summary: { totalRentals: 0, activeRentals: 0, recordedIncome: 0 },
      rentals: [],
    });
    assert.equal((await dashboard("?ownerId=student-2")).status, 400);
    assert.equal((await dashboard("?status=invalid")).status, 400);
    assert.equal((await dashboard("", null)).status, 401);
  });

  it("reflects later persisted booking and listing updates", async () => {
    await Booking.updateOne({ id: 3 }, { $set: { status: "completed" } });
    await Listing.updateOne({ id: 1 }, { $set: { title: "Updated lamp" } });
    const result = await dashboard();
    assert.deepEqual(result.body.summary,
      { totalRentals: 4, activeRentals: 1, recordedIncome: 5.3 });
    assert.equal(result.body.rentals[0].listingTitle, "Updated lamp");
  });
});
