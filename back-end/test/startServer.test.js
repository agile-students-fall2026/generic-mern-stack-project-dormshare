import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import express from "express";
import { describe, it } from "mocha";
import { startServer, installShutdownHandlers } from "../startServer.js";

function dependencies() {
  const events = [];
  const connection = { readyState: 1, close: async () => { events.push("close database"); } };
  const database = { connection, models: {}, allocateId() {} };
  return {
    events, connection, database,
    options: {
      env: { PORT: "0", JWT_SECRET: randomBytes(32).toString("hex") },
      connect: async () => { events.push("connect"); return connection; },
      databaseFactory: async () => { events.push("initialize"); return database; },
      appFactory: () => { events.push("create app"); return express(); },
    },
  };
}

describe("Backend database lifecycle", () => {
  it("rejects missing cloud photo settings on Render before connecting to Atlas", async () => {
    const fixture = dependencies();
    fixture.options.env.RENDER = "true";
    await assert.rejects(startServer(fixture.options), /PHOTO_STORAGE/);
    assert.deepEqual(fixture.events, []);
  });
  it("passes validated cloud photo settings into the app", async () => {
    const fixture = dependencies();
    Object.assign(fixture.options.env, { RENDER: "true", PHOTO_STORAGE: "cloudinary",
      CLOUDINARY_CLOUD_NAME: "fixture-cloud", CLOUDINARY_API_KEY: "fixture-key", CLOUDINARY_API_SECRET: "fixture-secret" });
    fixture.options.appFactory = ({ photoStorage }) => {
      assert.deepEqual(photoStorage, { cloudinary: { cloudName: "fixture-cloud", apiKey: "fixture-key", apiSecret: "fixture-secret" } });
      return express();
    };
    const runtime = await startServer(fixture.options);
    await runtime.close();
  });
  it("requires a private JWT secret before connecting to the database", async () => {
    const fixture = dependencies();
    delete fixture.options.env.JWT_SECRET;
    await assert.rejects(startServer(fixture.options), /JWT_SECRET/);
    assert.deepEqual(fixture.events, []);
  });
  it("waits for database initialization before opening HTTP and closes HTTP and database once", async () => {
    const fixture = dependencies();
    let release;
    fixture.options.databaseFactory = async () => {
      fixture.events.push("initialize");
      await new Promise((resolve) => { release = resolve; });
      return fixture.database;
    };
    const starting = startServer(fixture.options);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(fixture.events, ["connect", "initialize"]);
    release();
    const runtime = await starting;
    assert.equal(runtime.server.listening, true);
    assert.equal(runtime.database, fixture.database);
    assert.deepEqual(fixture.events, ["connect", "initialize", "create app"]);
    await Promise.all([runtime.close(), runtime.close()]);
    assert.equal(runtime.server.listening, false);
    assert.equal(fixture.events.filter((event) => event === "close database").length, 1);
  });

  it("never constructs an app after a connection failure and redacts the error", async () => {
    const fixture = dependencies();
    fixture.options.connect = async () => { throw new Error("mongodb+srv://private-secret@host/db"); };
    await assert.rejects(startServer(fixture.options), (error) => !error.message.includes("private-secret"));
    assert.deepEqual(fixture.events, []);
  });

  it("drains an active HTTP request before closing its database connection", async () => {
    const fixture = dependencies();
    let entered;
    let release;
    const inRequest = new Promise((resolve) => { entered = resolve; });
    const canFinish = new Promise((resolve) => { release = resolve; });
    fixture.options.appFactory = ({ database }) => {
      assert.equal(database, fixture.database);
      const app = express();
      app.get("/active", async (_request, response) => {
        entered();
        await canFinish;
        response.json({ ok: true });
      });
      return app;
    };
    const runtime = await startServer(fixture.options);
    // Keep this check about draining the active request, not the client's
    // independent keep-alive timeout (shutdown has its own bounded deadline).
    const response = fetch(`http://127.0.0.1:${runtime.server.address().port}/active`, {
      headers: { connection: "close" },
    });
    try {
      await inRequest;
      const closing = runtime.close();
      assert.equal(fixture.events.includes("close database"), false);
      release();
      assert.deepEqual(await (await response).json(), { ok: true });
      await closing;
      assert.equal(fixture.events.at(-1), "close database");
    } finally {
      release();
      await runtime.close();
    }
  });

  it("closes the connection after initialization failure", async () => {
    const fixture = dependencies();
    fixture.options.databaseFactory = async () => { throw new Error("initialization failed"); };
    await assert.rejects(startServer(fixture.options), /Backend startup failed/);
    assert.deepEqual(fixture.events, ["connect", "close database"]);
  });

  it("closes the connection if the requested port is already occupied", async () => {
    const owner = await startServer(dependencies().options);
    const fixture = dependencies();
    fixture.options.env.PORT = String(owner.server.address().port);
    try {
      await assert.rejects(startServer(fixture.options), /Backend startup failed/);
      assert.equal(fixture.events.at(-1), "close database");
    } finally {
      await owner.close();
    }
  });

  it("validates the port before attempting database access", async () => {
    const fixture = dependencies();
    fixture.options.env.PORT = "invalid";
    await assert.rejects(startServer(fixture.options), /PORT must/);
    assert.deepEqual(fixture.events, []);
  });

  it("listens on loopback only unless HOST is set (#270)", async () => {
    const runtime = await startServer(dependencies().options);
    try {
      assert.equal(runtime.server.address().address, "127.0.0.1");
    } finally {
      await runtime.close();
    }
    const fixture = dependencies();
    fixture.options.env.HOST = "0.0.0.0";
    const container = await startServer(fixture.options);
    try {
      assert.equal(container.server.address().address, "0.0.0.0");
    } finally {
      await container.close();
    }
  });

  it("validates HOST before attempting database access (#270)", async () => {
    const fixture = dependencies();
    fixture.options.env.HOST = "not an address";
    await assert.rejects(startServer(fixture.options), /HOST must/);
    assert.deepEqual(fixture.events, []);
  });

  it("handles both shutdown signals through the same idempotent runtime close", async () => {
    const fixture = dependencies();
    const runtime = await startServer(fixture.options);
    const processObject = new EventEmitter();
    const removeHandlers = installShutdownHandlers(runtime, { processObject });
    processObject.emit("SIGINT");
    processObject.emit("SIGTERM");
    await runtime.close();
    removeHandlers();
    assert.equal(fixture.events.filter((event) => event === "close database").length, 1);
    assert.equal(processObject.listenerCount("SIGINT"), 0);
    assert.equal(processObject.listenerCount("SIGTERM"), 0);
  });
});
