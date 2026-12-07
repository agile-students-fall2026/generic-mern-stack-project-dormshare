import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "mocha";
import { loadEnvironment } from "../config.js";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { createIdAllocator, reserveIds } from "../database/allocateId.js";
import { demoFixtures } from "../seed/fixtures.js";
import { seedDatabase } from "../seed/index.js";
import { SeedError, seedDefinitions } from "../seed/prepare.js";
import { productionSeedModels } from "../test/helpers/productionSeedModels.js";

loadEnvironment({ directory: fileURLToPath(new URL("../", import.meta.url)) });

describe("Atlas repeatable seeding (#199, explicit opt-in)", function () {
  this.timeout(60000);
  const prefix = `test199_${randomUUID().replaceAll("-", "")}`;
  const created = [];
  let connection;
  let models;
  let uri;

  function fixtures() {
    const data = demoFixtures();
    // Compound identity and report-counter fixtures are isolated test data only;
    // ordinary demo seeding deliberately leaves personal saves/read markers empty.
    data.savedItems.push({ userId: "student-2", listingId: 1, createdAt: "2026-10-30T09:00:00Z" });
    data.notificationReads.push({ userId: "student-2", notificationId: "message-1-1", readAt: "2026-10-30T10:00:00Z" });
    data.reports.push({ id: "DS-1000", reporterId: "student-2", rentalId: 101, conversationId: 1, listingId: 1,
      reason: "Other", description: "Isolated demo report.", imageName: "", status: "awaiting moderator review", createdAt: "2026-11-04T09:00:00Z" });
    return data;
  }
  const seed = (data = fixtures()) => seedDatabase({ database: { connection, models }, fixtures: data });
  const snapshot = async () => Object.fromEntries(await Promise.all(seedDefinitions.map(async (definition) => [
    definition.model, await models[definition.model].collection.find({}).sort({ _id: 1 }).toArray(),
  ])));

  before(async () => {
    uri = process.env.TEST_MONGODB_URI;
    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri))) {
      throw new Error("Set TEST_MONGODB_URI to a dedicated Atlas database named dormshare_test or dormshare_test_<suffix>.");
    }
    connection = await connectDatabase({ uri });
    for (const suffix of ["counters", ...seedDefinitions.map((definition) => definition.collection)]) {
      const name = `${prefix}_${suffix}`;
      await connection.createCollection(name);
      created.push(name);
    }
    models = productionSeedModels(connection, prefix);
  });
  after(async () => {
    if (!connection) return;
    try {
      for (const name of created) await connection.collection(name).drop().catch((error) => {
        if (error.code !== 26) throw new Error("Could not remove an isolated Atlas test collection.");
      });
    } finally { await connection.close(); }
  });

  it("validates every fixture before writing counters or feature records", async () => {
    const data = fixtures();
    data.itemRequests[0].responses[0].messageIds = [999];
    await assert.rejects(seed(data), SeedError);
    assert.equal(await models.Counter.countDocuments(), 0);
    for (const definition of seedDefinitions) assert.equal(await models[definition.model].countDocuments(), 0);
  });

  it("seeds related records once and preserves edits, auth versions, timestamps and read markers on rerun", async () => {
    const counts = await seed();
    assert.equal(counts.users.inserted, 2);
    assert.equal(counts.messages.inserted, 1);
    assert.equal((await models.Conversation.findOne({ id: 1 }).lean()).messages, undefined);
    assert.equal((await models.Message.findOne({ id: 1 }).lean()).conversationId, 1);
    await models.Listing.collection.updateOne({ id: 1 }, { $set: { title: "Edited by the owner", updatedAt: new Date("2027-01-01T00:00:00Z") } });
    await models.User.collection.updateOne({ id: "owner-1" }, { $set: { authVersion: 7, updatedAt: new Date("2027-01-01T00:00:00Z") } });
    await models.NotificationRead.collection.updateOne({ userId: "student-2", notificationId: "message-1-1" }, { $set: { readAt: new Date("2027-01-02T00:00:00Z") } });
    const before = await snapshot();
    const rerun = await seed();
    assert.equal(Object.values(rerun).every((count) => count.inserted === 0), true);
    assert.deepEqual(await snapshot(), before);
  });

  it("persists through reconnect and never lowers counters above stored or seeded IDs", async () => {
    await reserveIds(models.Counter, "booking", 500);
    await connection.close();
    connection = await connectDatabase({ uri });
    models = productionSeedModels(connection, prefix);
    const counts = await seed();
    assert.equal(Object.values(counts).every((count) => count.inserted === 0), true);
    assert.equal((await models.User.findOne({ id: "owner-1" }).lean()).authVersion, 7);
    assert.equal(await createIdAllocator(models.Counter)("booking"), 501);
    assert.equal(await createIdAllocator(models.Counter)("report"), 1001);
  });

  it("refuses to seed over a registered-user identity without changing feature data", async () => {
    await models.User.collection.updateOne({ id: "owner-1" }, { $set: { kind: "registered" } });
    const before = await snapshot();
    try {
      await assert.rejects(seed(), /different relationships/);
      assert.deepEqual(await snapshot(), before);
    } finally { await models.User.collection.updateOne({ id: "owner-1" }, { $set: { kind: "demo" } }); }
  });

  it("rolls back all feature inserts on a different-identity unique conflict while leaving counters safely reserved", async () => {
    const data = fixtures();
    data.listings.push({ ...data.listings[0], id: 2, title: "Must be rolled back" });
    data.reviews[0].id = 2; // conflicts with the existing booking+reviewer index
    const before = await snapshot();
    await assert.rejects(seed(data), SeedError);
    assert.deepEqual(await snapshot(), before);
    assert.equal(await models.Listing.countDocuments({ id: 2 }), 0);
    assert.equal(await createIdAllocator(models.Counter)("listing"), 3);
  });

  it("refuses to insert a booking against an existing declined or differently linked offer", async () => {
    const data = fixtures();
    data.rentals.push({ ...data.rentals[0], id: 102, status: "confirmed", sourceOfferId: 2 });
    const offer = { id: 2, conversationId: 1, type: "offer", senderId: "owner-1", sentAt: new Date("2026-10-30T10:00:00Z"),
      totalPrice: 10, startDate: "2026-11-01", endDate: "2026-11-03", status: "accepted", bookingId: 102 };
    const { conversationId: _conversationId, ...fixtureOffer } = offer;
    data.conversations[0].messages.push({ ...fixtureOffer, sentAt: offer.sentAt.toISOString() });
    for (const changes of [{ status: "declined", bookingId: undefined }, { status: "accepted", bookingId: 103 }]) {
      const stored = { ...offer, ...changes };
      if (stored.bookingId === undefined) delete stored.bookingId;
      await models.Message.collection.insertOne(stored);
      try {
        const before = await snapshot();
        await assert.rejects(seed(data), /offer\/booking relationship/);
        assert.deepEqual(await snapshot(), before);
        assert.equal(await models.Booking.countDocuments({ id: 102 }), 0);
      } finally { await models.Message.collection.deleteOne({ id: 2 }); }
    }
  });
});
