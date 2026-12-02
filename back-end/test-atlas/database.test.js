import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "mocha";
import { loadEnvironment } from "../config.js";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { createIdAllocator, initializeCounters } from "../database/allocateId.js";
import { counterSchema } from "../models/counter.js";

loadEnvironment({ directory: fileURLToPath(new URL("../", import.meta.url)) });

describe("Atlas foundation integration (explicit opt-in)", function () {
  this.timeout(30000);
  const prefix = `test198_${randomUUID().replaceAll("-", "")}`;
  const created = [];
  let connection;
  let Counter;
  let allocate;
  let uri;

  const bind = () => {
    Counter = connection.model("Counter198", counterSchema, `${prefix}_counters`);
    allocate = createIdAllocator(Counter);
  };

  before(async () => {
    uri = process.env.TEST_MONGODB_URI;
    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri))) {
      throw new Error("Set TEST_MONGODB_URI to a dedicated Atlas database named dormshare_test or dormshare_test_<suffix>.");
    }
    connection = await connectDatabase({ uri });
    // Only random, explicitly created collections are cleaned up. Never drop a
    // database or collections belonging to the app/other test runs.
    for (const suffix of ["counters", "bookings", "reports"]) {
      const name = `${prefix}_${suffix}`;
      await connection.createCollection(name);
      created.push(name);
    }
    bind();
    await connection.collection(`${prefix}_bookings`).insertOne({ id: 120, privateFixture: true });
    await connection.collection(`${prefix}_reports`).insertMany([{ id: "DS-999" }, { id: "DS-1000" }]);
    await initializeCounters({ collection: (name) => connection.collection(`${prefix}_${name}`) }, Counter);
  });

  after(async () => {
    if (!connection) return;
    try {
      for (const name of created) {
        await connection.collection(name).drop().catch((error) => {
          if (error.code !== 26) throw new Error("Could not remove an isolated Atlas test collection.");
        });
      }
    } finally {
      await connection.close();
    }
  });

  it("allocates distinct IDs under concurrency above existing numeric records", async () => {
    const ids = await Promise.all(Array.from({ length: 20 }, () => allocate("booking")));
    assert.equal(new Set(ids).size, 20);
    assert.equal(Math.min(...ids), 121);
    assert.equal(Math.max(...ids), 140);
    assert.equal(await allocate("report"), 1001);
  });

  it("retains counter state and existing records after reconnecting", async () => {
    const previous = await allocate("booking");
    await connection.close();
    connection = await connectDatabase({ uri });
    bind();
    assert.equal(await allocate("booking"), previous + 1);
    assert.equal((await connection.collection(`${prefix}_bookings`).findOne({ id: 120 })).privateFixture, true);
  });

  it("participates in a caller transaction, including rollback", async () => {
    const previous = await allocate("booking");
    const abort = new Error("intentional isolated-test rollback");
    await assert.rejects(connection.transaction(async (session) => {
      assert.equal(await allocate("booking", { session }), previous + 1);
      throw abort;
    }), (error) => error === abort);
    assert.equal(await allocate("booking"), previous + 1);
  });

  it("does not reset higher counters during another initialization", async () => {
    const previous = await allocate("booking");
    await initializeCounters({ collection: (name) => connection.collection(`${prefix}_${name}`) }, Counter);
    assert.equal(await allocate("booking"), previous + 1);
  });
});
