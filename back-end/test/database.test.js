import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import mongoose from "mongoose";
import { describe, it } from "mocha";
import { atlasDatabaseName, connectDatabase, DatabaseError } from "../database/connection.js";
import { createIdAllocator, initializeCounters, reserveIds } from "../database/allocateId.js";
import { createModels } from "../models/index.js";
import { createTestApp as createApp } from "./helpers/app.js";
import { mockData } from "./fixtures.js";
import { startTestServer } from "./helpers/server.js";

const uri = "mongodb+srv://fixture-user:fixture-secret@cluster.example.mongodb.net/dormshare_test";

describe("Atlas connection boundaries", () => {
  it("rejects missing settings, local servers, missing databases and reserved databases without contacting a driver", async () => {
    let contacted = false;
    for (const value of [undefined, "", "mongodb://127.0.0.1/dormshare", "mongodb+srv://cluster.mongodb.net/", "mongodb+srv://cluster.mongodb.net/admin"]) {
      await assert.rejects(connectDatabase({ uri: value, driver: { createConnection() { contacted = true; } } }), DatabaseError);
    }
    assert.equal(contacted, false);
    assert.equal(atlasDatabaseName(uri), "dormshare_test");
  });

  it("awaits connection readiness and releases a failed connection without exposing driver diagnostics", async () => {
    const connection = new EventEmitter();
    let closed = 0;
    const messages = [];
    connection.asPromise = async () => {
      const error = new Error(uri);
      connection.emit("error", error);
      throw error;
    };
    connection.close = async () => { closed += 1; };
    await assert.rejects(connectDatabase({
      uri, driver: { createConnection: () => connection },
      logger: { error: (message) => messages.push(message), warn: () => {} },
    }), (error) => error.status === 503 && !error.message.includes("fixture-secret"));
    assert.equal(closed, 1);
    assert.equal(messages.some((message) => message.includes(uri)), false);
  });

  it("returns the exact ready connection rather than the global Mongoose connection", async () => {
    const connection = new EventEmitter();
    let ready = false;
    connection.asPromise = async () => { ready = true; };
    const result = await connectDatabase({ uri, driver: { createConnection: () => connection } });
    assert.equal(ready, true);
    assert.equal(result, connection);
  });
});

describe("Connection-scoped model registration", () => {
  it("is repeatable, isolated between connections and validates counter bounds", async () => {
    const first = mongoose.createConnection();
    const second = mongoose.createConnection();
    try {
      const { Counter } = createModels(first);
      assert.equal(createModels(first).Counter, Counter);
      assert.notEqual(createModels(second).Counter, Counter);
      assert.equal(Counter.db, first);
      for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
        await assert.rejects(new Counter({ _id: "listing", value }).validate());
      }
      await new Counter({ _id: "listing", value: 0 }).validate();
    } finally {
      await first.close();
      await second.close();
    }
  });
});

describe("Shared ID allocation", () => {
  it("preserves the caller's transaction session and rejects uninitialized/exhausted counters", async () => {
    const session = {};
    let received;
    const allocate = createIdAllocator({ findOneAndUpdate: async (_filter, _update, options) => {
      received = options;
      return { value: 42 };
    } });
    assert.equal(await allocate("booking", { session }), 42);
    assert.equal(received.session, session);
    assert.equal(received.upsert, undefined);
    for (const value of [null, { value: 1.5 }, { value: Number.MAX_SAFE_INTEGER + 1 }]) {
      await assert.rejects(createIdAllocator({ findOneAndUpdate: async () => value })("booking"), DatabaseError);
    }
    await assert.rejects(allocate("__proto__"), TypeError);
  });

  it("retries only duplicate-key initialization races and rejects invalid reservations", async () => {
    let calls = 0;
    const Counter = { updateOne: async () => { if (++calls === 1) throw { code: 11000 }; } };
    await reserveIds(Counter, "listing", 20);
    assert.equal(calls, 2);
    await assert.rejects(reserveIds(Counter, "listing", -1), TypeError);
    const failure = new Error("not a duplicate");
    await assert.rejects(reserveIds({ updateOne: async () => { throw failure; } }, "listing", 20), (error) => error === failure);
  });

  it("initializes above stored IDs, preserves the report starting range, and refuses unsafe stored IDs", async () => {
    const reservations = new Map();
    const Counter = { updateOne: async (filter, update) => reservations.set(filter._id, update.$max.value) };
    const connection = { collection: (name) => ({ aggregate: () => ({ toArray: async () => name === "bookings" ? [{ value: 101 }] : [] }) }) };
    await initializeCounters(connection, Counter);
    assert.equal(reservations.get("booking"), 101);
    assert.equal(reservations.get("report"), 100);
    assert.equal(reservations.size, 8);
    const unsafe = { collection: () => ({ aggregate: () => ({ toArray: async () => [{ value: Infinity }] }) }) };
    await assert.rejects(initializeCounters(unsafe, Counter), DatabaseError);
  });
});

describe("Database outage behavior", () => {
  it("rejects API requests during disconnect and resumes after reconnect without loading mock data", async () => {
    const database = { connection: { readyState: 0 }, models: {} };
    let reads = 0;
    const server = await startTestServer(createApp({ database, accounts: { persistent: true }, store: { load: async () => { reads += 1; return mockData(); } } }));
    try {
      let response = await fetch(`${server.baseUrl}/api/health`);
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), { error: "Database is temporarily unavailable." });
      assert.equal(reads, 0);
      database.connection.readyState = 1;
      response = await fetch(`${server.baseUrl}/api/health`);
      assert.equal(response.status, 200);
    } finally {
      await server.close();
    }
  });
});
