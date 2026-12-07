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
import { notificationReadSchema } from "../models/notificationRead.js";
import { userSchema } from "../models/user.js";
import { createTestApp as createApp, fixtureToken } from "../test/helpers/app.js";
import { mockData } from "../test/fixtures.js";
import { startTestServer } from "../test/helpers/server.js";

loadEnvironment({ directory: fileURLToPath(new URL("../", import.meta.url)) });

// Notification read state and booking events (#217) against an isolated set of
// Atlas collections. Explicit opt-in: needs TEST_MONGODB_URI for a dormshare_test database.
describe("Atlas notification read state (#217, explicit opt-in)", function () {
  this.timeout(60000);
  const prefix = `test217_${randomUUID().replaceAll("-", "")}`;
  const names = Object.fromEntries(["users", "listings", "bookings", "locks", "reads", "counters"]
    .map((name) => [name, `${prefix}_${name}`]));
  const users = ["owner-1", "student-2", "student-3"];
  const created = [];
  let uri;
  let connection;
  let NotificationRead;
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
    const User = connection.model("User217", userSchema, names.users);
    const Listing = connection.model("Listing217", listingSchema, names.listings);
    const Booking = connection.model("Booking217", bookingSchema, names.bookings);
    const BookingLock = connection.model("BookingLock217", bookingLockSchema, names.locks);
    NotificationRead = connection.model("NotificationRead217", notificationReadSchema, names.reads);
    const Counter = connection.model("Counter217", counterSchema, names.counters);
    await Promise.all([User.init(), Listing.init(), Booking.init(), BookingLock.init(), NotificationRead.init(), Counter.init()]);
    await reserveIds(Counter, "booking", 0);
    for (const id of users) {
      await User.create({ id, kind: "demo", name: id, displayName: id, campusArea: "", emailVerified: false });
    }
    await Listing.create({
      id: 1, ownerId: "owner-1", title: "Lamp", category: "Electronics", description: "Synthetic listing",
      price: 5, image: "/listing-images/lamp.jpg", rentalTerms: "Return clean.", status: "published",
    });
    const app = createApp({
      database: {
        connection, models: { User, Listing, Booking, BookingLock, NotificationRead }, allocateId: createIdAllocator(Counter),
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
          if (error.code !== 26) throw new Error("Could not remove the isolated notification test collections.");
        });
      } finally { await connection?.close(); }
    }
  });

  async function api(method, path, body, user = "owner-1") {
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  let bookingId;

  it("notifies the owner of a booking stored in MongoDB", async () => {
    const made = await api("POST", "/bookings", { listingId: 1, startDate: "2031-06-01", endDate: "2031-06-03" }, "student-2");
    assert.equal(made.status, 201);
    bookingId = made.body.id;

    const owner = await api("GET", "/notifications");
    const request = owner.body.find((item) => item.id === `rental-${bookingId}-requested`);
    assert.equal(request.title, "New rental request");
    assert.match(request.message, /Lamp/);
    assert.equal(request.isRead, false);
    assert.equal((await api("GET", "/notifications", undefined, "student-3")).body
      .some((item) => item.id === `rental-${bookingId}-requested`), false);
  });

  it("keeps a read marker after a new connection and keeps it private to the user", async () => {
    const id = `rental-${bookingId}-requested`;
    assert.equal((await api("PATCH", `/notifications/${id}`, { isRead: true })).status, 200);

    const fresh = await connectDatabase({ uri });
    try {
      const stored = await fresh.collection(names.reads).findOne({ userId: "owner-1", notificationId: id });
      assert.ok(stored.readAt instanceof Date);
    } finally { await fresh.close(); }
    assert.equal((await api("GET", "/notifications")).body.find((item) => item.id === id).isRead, true);
    assert.equal(await NotificationRead.countDocuments({ userId: "student-2" }), 0);
  });

  it("keeps one marker when the same notification is marked at the same moment", async () => {
    const id = `rental-${bookingId}-requested`;
    const results = await Promise.all([1, 2, 3, 4].map(() => api("PATCH", `/notifications/${id}`, { isRead: true })));
    assert.ok(results.every((result) => result.status === 200));
    assert.equal(await NotificationRead.countDocuments({ userId: "owner-1", notificationId: id }), 1);
  });

  it("removes the marker when marked unread and refuses unknown notifications", async () => {
    const id = `rental-${bookingId}-requested`;
    const unread = await api("PATCH", `/notifications/${id}`, { isRead: false });
    assert.equal(unread.body.isRead, false);
    assert.equal(await NotificationRead.countDocuments({ userId: "owner-1", notificationId: id }), 0);

    const before = await NotificationRead.countDocuments();
    assert.equal((await api("PATCH", "/notifications/rental-999-requested", { isRead: true })).status, 404);
    assert.equal((await api("PATCH", `/notifications/${id}`, { isRead: "yes" })).status, 400);
    assert.equal((await api("PATCH", `/notifications/${id}`, { isRead: true }, "student-3")).status, 404);
    assert.equal(await NotificationRead.countDocuments(), before);
  });

  it("marks only the notifications the user can see with read-all", async () => {
    const visible = (await api("GET", "/notifications")).body.map((item) => item.id).sort();
    assert.ok(visible.includes(`rental-${bookingId}-requested`));
    const done = await api("POST", "/notifications/read-all");
    assert.equal(done.status, 200);
    assert.ok(done.body.every((item) => item.isRead));

    const markers = (await NotificationRead.find({ userId: "owner-1" }).lean()).map((row) => row.notificationId).sort();
    assert.deepEqual(markers, visible);
    assert.equal(await NotificationRead.countDocuments({ userId: "student-3" }), 0);
  });
});
