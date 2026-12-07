import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "mocha";
import { loadEnvironment } from "../config.js";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { createIdAllocator, reserveIds } from "../database/allocateId.js";
import { counterSchema } from "../models/counter.js";
import { userSchema } from "../models/user.js";
import { listingSchema } from "../models/listing.js";
import { bookingSchema } from "../models/booking.js";
import { conversationSchema } from "../models/conversation.js";
import { reportSchema } from "../models/report.js";
import { createTestApp as createApp, fixtureToken } from "../test/helpers/app.js";
import { startTestServer } from "../test/helpers/server.js";

loadEnvironment({ directory: fileURLToPath(new URL("../", import.meta.url)) });

describe("Atlas report persistence (#218)", function () {
  this.timeout(60000);

  const prefix = `test218_${randomUUID().replaceAll("-", "")}`;
  const schemas = {
    Counter: counterSchema,
    User: userSchema,
    Listing: listingSchema,
    Booking: bookingSchema,
    Conversation: conversationSchema,
    Report: reportSchema,
  };

  const collections = [];
  let connection, models, app, server, uri;

  const collectionName = (name) => `${prefix}_${name.toLowerCase()}`;

  async function start() {
    models = Object.fromEntries(Object.entries(schemas).map(([name, schema]) =>
      [name, connection.model(`${name}218`, schema, collectionName(name))]));

    await Promise.all(Object.values(models).map((model) => model.init()));

    app = createApp({
      database: {
        connection, models,
        allocateId: createIdAllocator(models.Counter),
      },
      store: {
        load: async () => { throw new Error("Unexpected mock read"); },
      },
    });

    server = await startTestServer(app);
  }

  const listing = (id, ownerId, status) => ({
    id, ownerId, status,
    title: `Test item ${id}`,
    category: "Study supplies",
    description: "Synthetic listing",
    image: "test.jpg",
    price: 5,
    rentalTerms: "Return clean.",
  });

  before(async () => {
    uri = process.env.TEST_MONGODB_URI;

    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri))) {
      throw new Error("A dedicated Atlas test database is required.");
    }

    connection = await connectDatabase({ uri });

    for (const name of Object.keys(schemas)) {
      const collection = collectionName(name);
      await connection.createCollection(collection);
      collections.push(collection);
    }

    await start();
    await reserveIds(models.Counter, "report", 100);

    await models.User.create(["owner-1", "student-2", "student-3"].map((id) => ({
      id, kind: "demo", name: id, displayName: id,
    })));

    await models.Listing.create([
      listing(1, "owner-1", "paused"),
      listing(2, "student-3", "published"),
      listing(3, "student-2", "draft"),
      listing(4, "student-3", "draft"),
    ]);

    const booking = {
      startDate: "2031-01-01",
      endDate: "2031-01-03",
      createdAt: "2030-12-01",
      totalPrice: 10,
      terms: { pricePerDay: 5 },
      status: "completed",
    };

    await models.Booking.create([
      {
        ...booking, id: 101, listingId: 1,
        ownerId: "owner-1", borrowerId: "student-2",
      },
      {
        ...booking, id: 102, listingId: 2,
        ownerId: "student-3", borrowerId: "owner-1",
      },
    ]);

    await models.Conversation.create([
      { id: 1, listingId: 1, participantIds: ["owner-1", "student-2"] },
      { id: 2, listingId: 2, participantIds: ["student-3", "owner-1"] },
      { id: 3, listingId: 2, participantIds: ["student-3", "student-2"] },
    ]);
  });

  after(async () => {
    try {
      await server?.close();
    } finally {
      try {
        if (connection) {
          for (const name of collections) {
            await connection.collection(name).drop().catch((error) => {
              if (error.code !== 26) throw error;
            });
          }
        }
      } finally {
        await connection?.close();
      }
    }
  });

  async function api(method, path, body, user = "student-2") {
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(user ? { authorization: `Bearer ${await fixtureToken(app, user)}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    return { status: response.status, body: await response.json() };
  }

  const send = (fields = {}, user = "student-2") =>
    api("POST", "/reports", {
      reason: "Damage",
      description: "  Synthetic report.  ",
      ...fields,
    }, user);

  it("persists linked reports using numeric references and server-assigned fields", async () => {
    const result = await send({
      rentalId: "101", conversationId: 1, listingId: "1",
      imageName: " evidence.png ",
      reporterId: "student-3", id: "DS-999", status: "resolved",
    });

    assert.equal(result.status, 201);
    assert.deepEqual(result.body, {
      id: "DS-101",
      reporterId: "student-2",
      rentalId: "101",
      conversationId: "1",
      listingId: "1",
      reason: "Damage",
      description: "Synthetic report.",
      imageName: "evidence.png",
      status: "awaiting moderator review",
      createdAt: result.body.createdAt,
    });
    assert.ok(Number.isFinite(Date.parse(result.body.createdAt)));

    const stored = await models.Report.findOne({ id: result.body.id }).lean();
    assert.equal(stored.rentalId, 101);
    assert.equal(stored.conversationId, 1);
    assert.equal(stored.listingId, 1);
    assert.equal(stored.reporterId, "student-2");
  });

  it("allows general reports, public listings and the reporter's own draft", async () => {
    const general = await send();
    assert.equal(general.status, 201);

    for (const field of ["rentalId", "conversationId", "listingId"]) {
      assert.equal(general.body[field], "");
    }

    const stored = await models.Report.findOne({ id: general.body.id }).lean();
    assert.equal(stored.rentalId, undefined);

    assert.equal((await send({ listingId: 2 })).status, 201);
    assert.equal((await send({ listingId: 3 })).status, 201);
    assert.equal((await send({ conversationId: 1 })).body.listingId, "1");
    assert.equal((await send({ rentalId: 101 }, "owner-1")).status, 201);
  });

  it("rejects invalid and unauthorized references without allocating IDs", async () => {
    const before = await models.Report.countDocuments();
    const counter = await models.Counter.findById("report").lean();

    for (const fields of [
      { rentalId: 102 },
      { conversationId: 2 },
      { listingId: 4 },
      { listingId: 1 },
      { rentalId: 999 },
      { conversationId: 999 },
      { listingId: 999 },
      { rentalId: 101, conversationId: 3 },
      { rentalId: 101, listingId: 2 },
      { rentalId: "1e2" },
      { rentalId: true },
      { listingId: "01" },
      { description: " " },
      { description: "a".repeat(2001) },
      { imageName: "../photo.png" },
      { reason: "Invalid" },
    ]) {
      assert.deepEqual(await send(fields), {
        status: 400, body: { error: "Invalid report details." },
      });
    }

    assert.equal(await models.Report.countDocuments(), before);
    assert.equal((await models.Counter.findById("report").lean()).value, counter.value);
  });

  it("allocates unique IDs for concurrent submissions", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => send())
    );

    assert.ok(results.every((result) => result.status === 201));
    assert.equal(new Set(results.map((result) => result.body.id)).size, 5);
  });

  it("preserves report privacy and retrieval across an application restart", async () => {
    const submitted = await send({ rentalId: 101 });
    assert.equal(submitted.status, 201);
    const path = `/reports/${submitted.body.id}`;

    await server.close();
    server = null;
    await connection.close();
    connection = await connectDatabase({ uri });
    await start();

    assert.deepEqual(await api("GET", path), {
      status: 200, body: submitted.body,
    });

    const forbidden = await api("GET", path, undefined, "owner-1");
    const unknown = await api("GET", "/reports/DS-99999", undefined, "owner-1");

    assert.equal(forbidden.status, 404);
    assert.deepEqual(forbidden, unknown);
    assert.equal((await api("GET", path, undefined, null)).status, 401);
  });

  it("keeps community rules static", async () => {
    const result = await api("GET", "/community-rules");
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.map((rule) => rule.id), [
      "suitable-items", "prohibited-items", "sharing-rules",
    ]);
  });
});
