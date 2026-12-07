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
import { listingSchema } from "../models/listing.js";
import { savedItemSchema } from "../models/savedItem.js";
import { userSchema } from "../models/user.js";
import { createTestApp as createApp, fixtureToken } from "../test/helpers/app.js";
import { mockData } from "../test/fixtures.js";
import { startTestServer } from "../test/helpers/server.js";

loadEnvironment({ directory: fileURLToPath(new URL("../", import.meta.url)) });

// Saved items and renter bookings (#215) against an isolated set of Atlas
// collections. Explicit opt-in: needs TEST_MONGODB_URI for a dormshare_test database.
describe("Atlas saved items and renter dashboard (#215, explicit opt-in)", function () {
  this.timeout(60000);
  const prefix = `test215_${randomUUID().replaceAll("-", "")}`;
  const names = Object.fromEntries(["users", "listings", "bookings", "locks", "saved", "counters"]
    .map((name) => [name, `${prefix}_${name}`]));
  const users = ["owner-1", "student-2", "student-3"];
  const created = [];
  let uri;
  let connection;
  let SavedItem;
  let Listing;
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
    const User = connection.model("User215", userSchema, names.users);
    Listing = connection.model("Listing215", listingSchema, names.listings);
    const Booking = connection.model("Booking215", bookingSchema, names.bookings);
    const BookingLock = connection.model("BookingLock215", bookingLockSchema, names.locks);
    SavedItem = connection.model("SavedItem215", savedItemSchema, names.saved);
    const Counter = connection.model("Counter215", counterSchema, names.counters);
    await Promise.all([User.init(), Listing.init(), Booking.init(), BookingLock.init(), SavedItem.init(), Counter.init()]);
    await reserveIds(Counter, "booking", 0);
    for (const id of users) {
      await User.create({ id, kind: "demo", name: id, displayName: id, campusArea: "", emailVerified: false });
    }
    const listing = (id, title, status = "published") => ({
      id, ownerId: "owner-1", title, category: "Electronics", description: "Synthetic listing",
      price: 5, image: "/listing-images/lamp.jpg", rentalTerms: "Return clean.", status,
    });
    await Listing.create([listing(1, "Lamp"), listing(2, "Kettle"), listing(3, "Fan", "paused")]);
    const app = createApp({
      database: {
        connection, models: { User, Listing, Booking, BookingLock, SavedItem }, allocateId: createIdAllocator(Counter),
      },
      store: { load: async () => mockData() },
    });
    for (const id of users) tokens[id] = await fixtureToken(app, id);
    server = await startTestServer(app);
  });

  after(async () => {
    try {
      await server?.close();
    } finally {
      try {
        if (connection) for (const name of created) await connection.collection(name).drop().catch((error) => {
          if (error.code !== 26) throw new Error("Could not remove the isolated saved item test collections.");
        });
      } finally { await connection?.close(); }
    }
  });

  async function api(method, path, body, user = "student-2") {
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : undefined };
  }

  it("stores a save once, even when the same save arrives at the same moment", async () => {
    const results = await Promise.all([1, 2, 3, 4].map(() => api("POST", "/saved-items", { listingId: 1 })));
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 200, 200, 201]);
    assert.equal(results[0].body.title, "Lamp");
    // Both the 201 and the 200 responses use the public Listing shape, like GET.
    const listed = (await api("GET", "/saved-items")).body.find((item) => item.id === 1);
    for (const result of results) {
      for (const key of ["_id", "__v", "createdAt", "updatedAt"]) assert.equal(key in result.body, false, key);
      assert.deepEqual(result.body, listed);
    }
    assert.equal(await SavedItem.countDocuments({ userId: "student-2", listingId: 1 }), 1);

    const fresh = await connectDatabase({ uri });
    try {
      const stored = await fresh.collection(names.saved).findOne({ userId: "student-2", listingId: 1 });
      assert.ok(stored.createdAt instanceof Date);
    } finally { await fresh.close(); }
  });

  it("lists only the caller's published saves and keeps users apart", async () => {
    assert.equal((await api("POST", "/saved-items", { listingId: 2 })).status, 201);
    assert.deepEqual((await api("GET", "/saved-items")).body.map((item) => item.id), [1, 2]);
    assert.deepEqual((await api("GET", "/saved-items", undefined, "student-3")).body, []);

    await Listing.updateOne({ id: 2 }, { $set: { status: "paused" } });
    assert.deepEqual((await api("GET", "/saved-items")).body.map((item) => item.id), [1]);
    assert.equal(await SavedItem.countDocuments({ userId: "student-2", listingId: 2 }), 1, "the save is hidden, not deleted");
    await Listing.updateOne({ id: 2 }, { $set: { status: "published" } });
    assert.deepEqual((await api("GET", "/saved-items")).body.map((item) => item.id), [1, 2]);
  });

  it("validates before writing", async () => {
    const before = await SavedItem.countDocuments();
    assert.equal((await api("POST", "/saved-items", { listingId: "1" })).status, 400);
    assert.equal((await api("POST", "/saved-items", { listingId: 0 })).status, 400);
    assert.equal((await api("POST", "/saved-items", { listingId: 999 })).status, 404);
    assert.equal((await api("POST", "/saved-items", { listingId: 3 })).status, 404);
    assert.equal((await api("POST", "/saved-items", { listingId: 1 }, "owner-1")).status, 403);
    assert.equal(await SavedItem.countDocuments(), before);
  });

  it("removes a save and answers 204 again when it is already gone", async () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      assert.equal((await api("DELETE", "/saved-items", { listingId: 2 })).status, 204);
    }
    assert.deepEqual((await api("GET", "/saved-items")).body.map((item) => item.id), [1]);
    assert.equal((await api("GET", "/saved-items", undefined, "student-3")).status, 200);
  });

  it("shows a stored booking on the renter's dashboard with its listing title", async () => {
    const made = await api("POST", "/bookings", { listingId: 1, startDate: "2031-05-01", endDate: "2031-05-04" });
    assert.equal(made.status, 201);

    const mine = await api("GET", "/rentals/mine");
    assert.equal(mine.status, 200);
    const shown = mine.body.find((rental) => rental.id === made.body.id);
    assert.equal(shown.listingTitle, "Lamp");
    assert.equal(shown.borrowerId, "student-2");
    for (const key of ["_id", "__v", "updatedAt", "sourceOfferId"]) assert.equal(Object.hasOwn(shown, key), false);
    assert.deepEqual((await api("GET", "/rentals/mine", undefined, "student-3")).body, []);
    assert.deepEqual((await api("GET", "/rentals/mine", undefined, "owner-1")).body, []);
  });
});
