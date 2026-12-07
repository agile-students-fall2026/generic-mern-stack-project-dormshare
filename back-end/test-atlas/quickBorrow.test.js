import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "mocha";
import { loadEnvironment } from "../config.js";
import { createIdAllocator, reserveIds } from "../database/allocateId.js";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { counterSchema } from "../models/counter.js";
import { quickBorrowRequestSchema } from "../models/quickBorrowRequest.js";
import { userSchema } from "../models/user.js";
import { createTestApp as createApp, fixtureToken } from "../test/helpers/app.js";
import { mockData } from "../test/fixtures.js";
import { startTestServer } from "../test/helpers/server.js";

loadEnvironment({ directory: fileURLToPath(new URL("../", import.meta.url)) });

// Quick Borrow persistence (#213) against an isolated set of Atlas collections.
describe("Atlas quick borrow persistence (#213, explicit opt-in)", function () {
  this.timeout(60000);
  const prefix = `test213_${randomUUID().replaceAll("-", "")}`;
  const names = { users: `${prefix}_users`, requests: `${prefix}_requests`, counters: `${prefix}_counters` };
  const data = mockData();
  const created = [];
  let uri;
  let connection;
  let QuickBorrowRequest;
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
    const User = connection.model("User213", userSchema, names.users);
    QuickBorrowRequest = connection.model("QuickBorrowRequest213", quickBorrowRequestSchema, names.requests);
    const Counter = connection.model("Counter213", counterSchema, names.counters);
    await Promise.all([User.init(), QuickBorrowRequest.init(), Counter.init()]);
    await reserveIds(Counter, "quickBorrowRequest", 0);
    for (const id of ["owner-1", "student-2"]) {
      await User.create({ id, kind: "demo", name: id, displayName: id, campusArea: "", emailVerified: false });
    }
    const app = createApp({
      database: { connection, models: { User, QuickBorrowRequest }, allocateId: createIdAllocator(Counter) },
      store: { load: async () => data },
    });
    for (const id of ["owner-1", "student-2"]) tokens[id] = await fixtureToken(app, id);
    server = await startTestServer(app);
  });

  after(async () => {
    try {
      await server?.close();
    } finally {
      try {
        if (connection) for (const name of created) await connection.collection(name).drop().catch((error) => {
          if (error.code !== 26) throw new Error("Could not remove the isolated quick borrow test collections.");
        });
      } finally { await connection?.close(); }
    }
  });

  async function api(path, { method = "GET", body, user = "student-2" } = {}) {
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${tokens[user]}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  const post = (itemName, user = "student-2") => api("/quick-borrow", {
    method: "POST", user,
    body: { itemName, neededBy: "2031-01-05", borrowDuration: "2 hours", approximateArea: "Library", details: "Synthetic request" },
  });

  it("stores requests with allocated IDs and the existing response shape", async () => {
    const parallel = await Promise.all(["Charger", "Cable", "Lamp"].map((name) => post(name)));
    assert.ok(parallel.every((result) => result.status === 201));
    assert.equal(new Set(parallel.map((result) => result.body.id)).size, 3);
    const [{ body }] = parallel;
    assert.equal(body.requesterId, "student-2");
    assert.equal(body.status, "open");
    assert.equal(body.neededTime, "");
    for (const key of ["_id", "__v"]) assert.equal(Object.hasOwn(body, key), false);

    const fresh = await connectDatabase({ uri });
    try {
      const stored = await fresh.collection(names.requests).findOne({ id: body.id });
      assert.equal(stored.itemName, body.itemName);
      assert.equal(stored.createdAt, body.createdAt);
    } finally { await fresh.close(); }
  });

  it("validates before writing", async () => {
    const before = await QuickBorrowRequest.countDocuments();
    const bad = await api("/quick-borrow", { method: "POST", body: { itemName: "Lamp", neededBy: "2031-02-30" } });
    assert.equal(bad.status, 400);
    assert.equal(await QuickBorrowRequest.countDocuments(), before);
  });

  it("lists persisted requests newest first and splits the board by requester", async () => {
    const mine = await post("Owner's drill", "owner-1");
    const all = await api("/quick-borrow", { user: "owner-1" });
    assert.equal(all.status, 200);
    assert.ok(all.body.some((item) => item.id === mine.body.id));
    const sorted = [...all.body].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    assert.deepEqual(all.body.map((item) => item.id), sorted.map((item) => item.id));

    const ownBoard = await api("/requests-board?type=mine", { user: "owner-1" });
    assert.deepEqual(ownBoard.body.filter((item) => item.type === "quick").map((item) => item.id), [mine.body.id]);
    const othersBoard = await api("/requests-board?type=quick", { user: "owner-1" });
    assert.ok(othersBoard.body.every((item) => item.requesterId !== "owner-1"));
    assert.ok(othersBoard.body.length >= 3);
  });
});
