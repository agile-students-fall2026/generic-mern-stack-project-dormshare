import assert from "node:assert/strict";
import mongoose from "mongoose";
import { afterEach, beforeEach, describe, it } from "mocha";
import { demoFixtures } from "../seed/fixtures.js";
import { prepareFixtures, SeedError } from "../seed/prepare.js";
import { assertSeedModels, seedDatabase } from "../seed/index.js";
import { runSeed, seedOptions } from "../seed/runSeed.js";
import { seedTestModels } from "./helpers/seedModels.js";
import { productionSeedModels } from "./helpers/productionSeedModels.js";
import { createModels } from "../models/index.js";

function offerFixtures() {
  const fixtures = demoFixtures();
  fixtures.rentals.push({ ...fixtures.rentals[0], id: 102, status: "confirmed", sourceOfferId: 2 });
  fixtures.conversations[0].messages.push({ id: 2, type: "offer", senderId: "owner-1", sentAt: "2026-10-30T10:00:00Z",
    totalPrice: 10, startDate: "2026-11-01", endDate: "2026-11-03", status: "accepted", bookingId: 102 });
  return fixtures;
}

describe("Demo fixture validation and mapping (#199)", () => {
  it("maps rentals to bookings and nested chats to globally identified messages without mutating input", () => {
    const fixtures = demoFixtures();
    const snapshot = structuredClone(fixtures);
    const prepared = prepareFixtures(fixtures);
    assert.deepEqual(fixtures, snapshot);
    assert.equal(prepared.conversations[0].messages, undefined);
    assert.equal(prepared.conversations[0].participantKey, JSON.stringify(["owner-1", "student-2"]));
    assert.equal(prepared.messages[0].conversationId, 1);
    assert.equal(prepared.users.every((user) => user.kind === "demo"), true);
  });

  it("rejects private account fields, unknown fields, duplicate IDs and invalid related records", () => {
    for (const mutate of [
      (data) => { data.users[0].password = "private-fixture"; },
      (data) => { data.users[0].passwordHash = "private-fixture"; },
      (data) => { data.users[0].email = "private@nyu.edu"; },
      (data) => { data.users[0].kind = "registered"; },
      (data) => { data.users[0].authVersion = -1; },
      (data) => { data.users[0].id = "account-private"; },
      (data) => { data.listings[0].ownerId = "missing"; },
      (data) => { data.rentals[0].endDate = "2026-02-30"; },
      (data) => { data.rentals[0].terms.privateToken = "secret"; },
      (data) => { data.conversations[0].participantIds = ["owner-1", "owner-1"]; },
      (data) => { data.conversations[0].messages[0].id = 0; },
      (data) => { data.conversations[0].messages[0].sentAt = "invalid"; },
      (data) => { data.conversations[0].messages[0].sentAt = "2026-02-30T09:00:00Z"; },
      (data) => { data.conversations.push(structuredClone(data.conversations[0])); },
      (data) => { data.conversations[0].messages.push(structuredClone(data.conversations[0].messages[0])); },
      (data) => { data.itemRequests[0].responses[0].messageIds = [999]; },
      (data) => { data.itemRequests[0].responses.push(structuredClone(data.itemRequests[0].responses[0])); },
      (data) => { data.quickBorrowRequests[0].neededBy = "2026-02-30"; },
      (data) => { data.reviews[0].createdAt = "2026-02-30"; },
      (data) => { data.savedItems.push({ userId: "owner-1", listingId: 1, createdAt: "2026-11-01T09:00:00Z" }); },
      (data) => { data.notificationReads.push({ userId: "owner-1", notificationId: "message-1-1", readAt: "2026-11-01T09:00:00Z" }); },
    ]) {
      const fixtures = demoFixtures();
      mutate(fixtures);
      assert.throws(() => prepareFixtures(fixtures), (error) => error instanceof SeedError && !error.message.includes("private-fixture"));
    }
  });

  it("accepts consistent offer/booking links and compound feature records", () => {
    const fixtures = demoFixtures();
    const booking = { ...fixtures.rentals[0], id: 102, status: "confirmed", sourceOfferId: 2 };
    fixtures.rentals.push(booking);
    fixtures.conversations[0].messages.push({ id: 2, type: "offer", senderId: "owner-1", sentAt: "2026-10-30T10:00:00Z",
      totalPrice: 10, startDate: booking.startDate, endDate: booking.endDate, status: "accepted", bookingId: 102 });
    fixtures.notificationReads.push({ userId: "student-2", notificationId: "message-1-1", readAt: "2026-11-01T09:00:00Z" });
    fixtures.savedItems.push({ userId: "student-2", listingId: 1, createdAt: "2026-11-01T09:00:00Z" });
    fixtures.notificationReads.push({ userId: "student-2", notificationId: "rental-101-completed", readAt: "2026-11-04T09:00:00Z" });
    fixtures.reports.push({ id: "DS-101", reporterId: "student-2", rentalId: 101, conversationId: 1, listingId: 1,
      reason: "Other", description: "Demo report.", imageName: "", status: "awaiting moderator review", createdAt: "2026-11-04T09:00:00Z" });
    assert.equal(prepareFixtures(fixtures).messages.length, 2);
    fixtures.rentals[1].sourceOfferId = 999;
    assert.throws(() => prepareFixtures(fixtures), SeedError);
  });

  it("validates explicit source requests on counter offers", () => {
    const fixtures = offerFixtures();
    fixtures.conversations[0].messages[1].sourceRequestId = 102;
    const prepared = prepareFixtures(fixtures);
    assert.equal(prepared.messages[1].sourceRequestId, 102);
    fixtures.conversations[0].messages[1].sourceRequestId = 101;
    assert.throws(() => prepareFixtures(fixtures), SeedError);
  });

  it("accepts an extension closed by a completed return and rejects it on an active rental", () => {
    const fixtures = demoFixtures();
    fixtures.rentals[0].extensionRequest = { newEndDate: "2026-11-05", status: "cancelled", resolvedAt: "2026-11-03T09:00:00Z" };
    assert.equal(prepareFixtures(fixtures).rentals[0].extensionRequest.status, "cancelled");
    fixtures.rentals[0].status = "active";
    assert.throws(() => prepareFixtures(fixtures), SeedError);
  });

  it("validates embedded extension and pickup/return records rather than accepting opaque objects", () => {
    const fixtures = demoFixtures();
    fixtures.rentals[0].extensionRequest = { newEndDate: "2026-11-03", status: "approved" };
    fixtures.rentals[0].pickupCheck = { condition: "As described", accessoriesComplete: true, notes: "", confirmedBy: "student-2", confirmedAt: "2026-11-01T09:00:00Z" };
    fixtures.rentals[0].returnCheck = { condition: "As described", accessoriesComplete: true, notes: "", confirmedBy: "owner-1", confirmedAt: "2026-11-03T09:00:00Z" };
    prepareFixtures(fixtures);
    fixtures.rentals[0].pickupCheck.confirmedBy = "owner-1";
    assert.throws(() => prepareFixtures(fixtures), SeedError);
    fixtures.rentals[0].pickupCheck.confirmedBy = "student-2";
    fixtures.rentals[0].extensionRequest.newEndDate = "2026-02-30";
    assert.throws(() => prepareFixtures(fixtures), SeedError);
  });
});

describe("Seed command boundaries", () => {
  it("previews offline and requires explicit stopped-backend acknowledgement before connecting", async () => {
    let connects = 0;
    const connect = async () => { connects += 1; };
    const result = await runSeed({ dryRun: true, connect });
    assert.equal(result.mode, "preview");
    assert.equal(result.counts.messages, 1);
    assert.ok(result.requiredModels.includes("User"));
    await assert.rejects(runSeed({ connect }), SeedError);
    const fixtures = demoFixtures();
    fixtures.users[0].passwordHash = "private-fixture";
    await assert.rejects(runSeed({ fixtures, backendStopped: true, connect }), SeedError);
    assert.equal(connects, 0);
    assert.deepEqual(seedOptions(["--dry-run"]), { dryRun: true });
    assert.deepEqual(seedOptions(["--apply", "--backend-stopped"]), { backendStopped: true });
    for (const args of [[], ["--apply"], ["--force"], ["--dry-run", "--apply"], ["--apply", "--apply"]]) {
      assert.throws(() => seedOptions(args), SeedError);
    }
  });
});

describe("Insert-only seed orchestration", () => {
  let connection;
  let models;
  let stores;
  let events;
  let session;

  beforeEach(() => {
    connection = mongoose.createConnection();
    models = seedTestModels(connection, "offline199");
    stores = new Map(Object.keys(models).map((key) => [key, []]));
    events = [];
    session = {};
    connection.transaction = async (work) => {
      events.push("transaction");
      const snapshot = structuredClone(stores);
      try { return await work(session); } catch (error) { stores = snapshot; throw error; }
    };
    for (const [name, Model] of Object.entries(models)) {
      Model.init = async () => {};
      const matches = (filter, record) => Object.entries(filter).every(([key, value]) => record[key] === value);
      Model.collection.findOne = async (filter, options) => {
        assert.equal(options.session, session);
        const record = stores.get(name).find((record) => matches(filter, record));
        if (!record) return null;
        return Object.fromEntries(Object.entries(record).filter(([key]) => options.projection?.[key] === 1));
      };
      Model.collection.aggregate = () => ({ toArray: async () => {
        const values = stores.get(name).map((record) => name === "Report" ? Number(record.id.slice(3)) : record.id);
        return values.length ? [{ value: Math.max(...values) }] : [];
      } });
      Model.collection.updateOne = async (filter, update, options) => {
        assert.deepEqual(Object.keys(update), ["$setOnInsert"]);
        assert.equal(options.session, session);
        events.push(name);
        if (stores.get(name).some((record) => matches(filter, record))) return { upsertedCount: 0 };
        stores.get(name).push(structuredClone(update.$setOnInsert));
        return { upsertedCount: 1 };
      };
    }
    models.Counter.updateOne = async (filter, update) => {
      events.push("reserve");
      const found = stores.get("Counter").find((record) => record._id === filter._id);
      if (found) found.value = Math.max(found.value, update.$max.value);
      else stores.get("Counter").push({ _id: filter._id, value: update.$max.value });
    };
  });
  afterEach(async () => { await connection.close(); });
  const seed = (fixtures = demoFixtures()) => seedDatabase({ database: { connection, models }, fixtures });

  function useProductionSchemas() {
    const previous = models;
    models = productionSeedModels(connection, "offline199_production");
    // Only database IO is synthetic; construction, defaults, middleware,
    // validation, indexes and seed orchestration use the real feature schemas.
    for (const [name, Model] of Object.entries(models)) {
      Model.init = previous[name].init;
      for (const method of ["findOne", "aggregate", "updateOne"]) {
        Model.collection[method] = previous[name].collection[method];
      }
    }
    models.Counter.updateOne = previous.Counter.updateOne;
  }

  it("seeds the full production fixture graph twice and preserves feature activity", async () => {
    const fixtures = demoFixtures();
    // Check the app's actual registry as well as the isolated test bindings.
    const registryConnection = mongoose.createConnection();
    try {
      assertSeedModels({ connection: registryConnection, models: createModels(registryConnection) }, prepareFixtures(fixtures));
    } finally { await registryConnection.close(); }
    useProductionSchemas();
    const first = await seed(fixtures);
    assert.equal(first.reviews.inserted, 1);
    assert.equal(first.quickBorrowRequests.inserted, 1);
    assert.equal(stores.get("QuickBorrowRequest")[0].status, "open");
    assert.equal(typeof stores.get("Message")[0].sentAt, "string");
    assert.equal(typeof stores.get("ItemRequest")[0].createdAt, "string");
    stores.get("Listing")[0].title = "Owner's later edit";
    stores.get("User")[0].authVersion = 7;
    stores.get("Review")[0].comment = "Updated review";
    stores.get("ItemRequest")[0].details = "Updated request";
    stores.get("QuickBorrowRequest")[0].details = "Updated quick request";
    const before = structuredClone(stores);
    const second = await seed(fixtures);
    assert.ok(Object.values(second).every(({ inserted }) => inserted === 0));
    assert.deepEqual(stores, before);
  });

  it("seeds a direct chat and its request reference twice through real schemas without overwriting later messages", async () => {
    useProductionSchemas();
    const fixtures = demoFixtures();
    fixtures.conversations.push({ id: 2, listingId: null, participantIds: ["owner-1", "student-2"], messages: [{
      id: 2, senderId: "owner-1", type: "text", text: "I have a charger", sentAt: "2026-11-04T10:00:00Z", reference: { type: "quick", id: 1 },
    }] });
    const first = await seed(fixtures);
    assert.equal(first.conversations.inserted, 2);
    assert.deepEqual(stores.get("Message")[1].reference, { type: "quick", id: 1 });
    stores.get("Message").push({ id: 3, conversationId: 2, senderId: "student-2", type: "text", text: "Later activity", sentAt: "2026-11-04T11:00:00Z" });
    const before = structuredClone(new Map([...stores].filter(([name]) => name !== "Counter")));
    assert.ok(Object.values(await seed(fixtures)).every(({ inserted }) => inserted === 0));
    assert.deepEqual(new Map([...stores].filter(([name]) => name !== "Counter")), before);
    assert.equal(stores.get("Counter").find((counter) => counter._id === "message").value, 3);
  });

  it("rejects a closed Quick Borrow fixture through its production schema before writes", async () => {
    useProductionSchemas();
    const fixtures = demoFixtures();
    fixtures.quickBorrowRequests[0].status = "closed";
    await assert.rejects(seed(fixtures), /QuickBorrowRequest schema/);
    assert.deepEqual(events, []);
  });

  it("reserves IDs before inserts, writes in dependency order and never changes existing records", async () => {
    const first = await seed();
    assert.equal(first.users.inserted, 2);
    assert.equal(first.messages.inserted, 1);
    assert.ok(events.indexOf("reserve") < events.indexOf("User"));
    assert.ok(events.indexOf("User") < events.indexOf("Listing"));
    assert.ok(events.indexOf("Conversation") < events.indexOf("Message"));
    stores.get("Listing")[0].title = "Edited by owner";
    stores.get("User")[0].authVersion = 7;
    stores.get("User")[0].passwordHash = "private-sentinel";
    stores.get("User")[0].updatedAt = new Date("2027-01-01T00:00:00Z");
    const before = structuredClone(stores);
    const rerun = await seed();
    assert.equal(rerun.users.inserted, 0);
    assert.equal(rerun.users.existing, 2);
    assert.deepEqual(stores, before);
  });

  it("rejects missing models, wrong connections and missing identity indexes before reservations", async () => {
    const User = models.User;
    delete models.User;
    await assert.rejects(seed(), /Feature models are not registered/);
    models.User = { ...User, db: {} };
    await assert.rejects(seed(), /shared database connection/);
    models.User = User;
    const original = User.schema.indexes;
    User.schema.indexes = () => [];
    await assert.rejects(seed(), /unique seed identity index/);
    User.schema.indexes = original;
    assert.equal(events.length, 0);
  });

  it("validates the entire fixture set and every real schema before reserving or inserting anything", async () => {
    const fixtures = demoFixtures();
    fixtures.listings[0].title = "reject-by-model";
    await assert.rejects(seed(fixtures), /Listing schema/);
    assert.equal(events.length, 0);
    fixtures.listings[0].title = "Lamp";
    fixtures.reviews[0].bookingId = 999;
    await assert.rejects(seed(fixtures), SeedError);
    assert.equal(events.length, 0);
  });

  it("refuses schemas that cast numeric public IDs to strings", async () => {
    const wrongIdSchema = models.Listing.schema.clone();
    wrongIdSchema.remove("id");
    wrongIdSchema.add({ id: String });
    models.Listing = connection.model("WrongListingId", wrongIdSchema, "offline199_wrong_listing");
    await assert.rejects(seed(), /Listing schema/);
    assert.equal(events.length, 0);
  });

  it("refuses registered-user or changed-relationship collisions and stale review permissions", async () => {
    stores.get("User").push({ id: "owner-1", kind: "registered", passwordHash: "private-sentinel" });
    await assert.rejects(seed(), /different relationships/);
    assert.equal(stores.get("Listing").length, 0);
    stores.get("User").length = 0;
    stores.get("Booking").push({ ...demoFixtures().rentals[0], status: "cancelled" });
    await assert.rejects(seed(), /does not allow a new demo review/);
    assert.equal(stores.get("User").length, 0);
  });

  for (const [name, changes] of [
    ["declined", { status: "declined", bookingId: undefined }],
    ["accepted for another booking", { status: "accepted", bookingId: 103 }],
    ["accepted without a booking link", { status: "accepted", bookingId: undefined }],
  ]) it(`refuses a missing booking when its stored offer is ${name}`, async () => {
    const fixtures = offerFixtures();
    const offer = prepareFixtures(fixtures).messages.find((message) => message.id === 2);
    stores.get("Message").push({ ...offer, ...changes });
    const before = new Map([...stores].filter(([name]) => name !== "Counter"));
    const snapshot = structuredClone(before);
    await assert.rejects(seed(fixtures), /offer\/booking relationship/);
    assert.deepEqual(new Map([...stores].filter(([name]) => name !== "Counter")), snapshot);
    assert.equal(events.includes("Booking"), false);
  });

  for (const [name, changes] of [
    ["another source offer", { sourceOfferId: 3 }],
    ["different terms", { totalPrice: 99 }],
  ]) it(`refuses a missing accepted offer when its stored booking has ${name}`, async () => {
    const fixtures = offerFixtures();
    stores.get("Booking").push({ ...fixtures.rentals[1], ...changes });
    const before = structuredClone(new Map([...stores].filter(([name]) => name !== "Counter")));
    await assert.rejects(seed(fixtures), /offer\/booking relationship/);
    assert.deepEqual(new Map([...stores].filter(([name]) => name !== "Counter")), before);
    assert.equal(events.includes("Message"), false);
  });

  it("inserts a consistent missing side and preserves complete pairs after later booking changes", async () => {
    const fixtures = offerFixtures();
    const offer = prepareFixtures(fixtures).messages.find((message) => message.id === 2);
    stores.get("Message").push(offer);
    await seed(fixtures);
    assert.equal(stores.get("Booking").find((booking) => booking.id === 102).sourceOfferId, 2);
    stores.get("Booking").find((booking) => booking.id === 102).endDate = "2026-11-05";
    stores.get("Booking").find((booking) => booking.id === 102).totalPrice = 20;
    const before = structuredClone(stores);
    await seed(fixtures);
    assert.deepEqual(stores, before);
    // The reverse case can also be backfilled if stored booking terms/link agree.
    stores.get("Message").splice(stores.get("Message").findIndex((message) => message.id === 2), 1);
    Object.assign(stores.get("Booking").find((booking) => booking.id === 102), fixtures.rentals[1]);
    await seed(fixtures);
    assert.equal(stores.get("Message").find((message) => message.id === 2).bookingId, 102);
  });

  it("checks the actual Mongoose-prepared pair when a schema setter changes an offer field", async () => {
    models.Message.schema.path("status").set((status) => status === "accepted" ? "declined" : status);
    await assert.rejects(seed(offerFixtures()), /offer\/booking relationship/);
    assert.equal(events.includes("Booking"), false);
  });

  it("retries an aborted duplicate-key race once and surfaces other failures without private details", async () => {
    const transaction = connection.transaction;
    let calls = 0;
    connection.transaction = async (work) => {
      if (++calls === 1) throw { code: 11000, message: "private-key" };
      return transaction(work);
    };
    await seed();
    assert.equal(calls, 2);
    connection.transaction = async () => { throw { code: 11000, message: "private-key" }; };
    await assert.rejects(seed(), (error) => error instanceof SeedError && !error.message.includes("private-key"));
    connection.transaction = async () => { throw new Error("private-key"); };
    await assert.rejects(seed(), (error) => error instanceof SeedError && !error.message.includes("private-key"));
  });

  it("closes the connection when the real registry is not ready", async () => {
    let closed = 0;
    const fake = { close: async () => { closed += 1; } };
    await assert.rejects(runSeed({ backendStopped: true, connect: async () => fake, modelsFactory: () => ({}) }), SeedError);
    assert.equal(closed, 1);
  });

  it("runs the apply path and closes the shared connection after success", async () => {
    let closed = 0;
    const originalClose = connection.close.bind(connection);
    connection.close = async () => { closed += 1; await originalClose(); };
    const result = await runSeed({ backendStopped: true, connect: async () => connection, modelsFactory: () => models });
    assert.equal(result.mode, "applied");
    assert.equal(result.counts.users.inserted, 2);
    assert.equal(closed, 1);
  });
});
