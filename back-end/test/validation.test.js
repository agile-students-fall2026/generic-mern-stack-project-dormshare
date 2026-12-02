import assert from "node:assert/strict";
import express from "express";
import { body, query } from "express-validator";
import { afterEach, beforeEach, describe, it } from "mocha";
import { HttpError, requireRecord } from "../errors.js";
import { errorHandler } from "../middleware/errorHandler.js";
import { bodyId, calendarDate, paramId, validateRequest } from "../middleware/validateRequest.js";
import { createTestApp as createApp, fixtureToken } from "./helpers/app.js";
import { startTestServer } from "./helpers/server.js";

describe("Shared pre-write validation (#200)", () => {
  let server;
  let writes;

  beforeEach(async () => {
    writes = [];
    const app = express();
    app.use(express.json());
    app.post("/records/:id", validateRequest([
      paramId(), bodyId("listingId"), calendarDate("startDate"),
      body("title").isString().withMessage("Must be text.").bail().trim()
        .isLength({ min: 1, max: 80 }).withMessage("Use 1-80 characters."),
      body("status").isIn(["draft", "published"]).withMessage("Choose a valid status."),
      body("isRead").custom((value) => typeof value === "boolean").withMessage("Must be a boolean."),
      query("page").optional().isInt({ min: 1, max: 100 }).withMessage("Choose a valid page.").toInt(),
    ], { exactBody: true }), (request, response) => {
      writes.push(request.validated);
      response.status(201).json(request.validated);
    });
    app.post("/allowlist", validateRequest([bodyId("listingId")]), (request, response) => {
      writes.push(request.validated.body);
      response.json(request.validated.body);
    });
    app.use(errorHandler);
    server = await startTestServer(app);
  });

  afterEach(async () => { await server?.close(); });

  const valid = () => ({ listingId: 2, title: " Lamp ", startDate: "2028-02-29", status: "draft", isRead: false });
  const send = (body, path = "/records/12") => fetch(`${server.baseUrl}${path}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  it("passes sanitized, location-separated, allowlisted values to a write", async () => {
    const response = await send(valid(), "/records/12?page=2");
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), {
      body: { ...valid(), title: "Lamp" }, params: { id: 12 }, query: { page: 2 },
    });
    assert.equal(writes.length, 1);
  });

  it("rejects invalid JSON ID types and unsafe ranges before any write", async () => {
    for (const listingId of [undefined, "2", null, false, [], {}, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      const response = await send({ ...valid(), listingId });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).errors.listingId, "Must be a positive safe integer.");
    }
    assert.equal(writes.length, 0);
  });

  it("rejects malformed URL IDs instead of coercing partial numeric strings", async () => {
    for (const id of ["0", "-1", "01", "1e2", "12oops", "1.2", "9007199254740992", "507f1f77bcf86cd799439011"]) {
      const response = await send(valid(), `/records/${id}`);
      assert.equal(response.status, 400, id);
      assert.ok((await response.json()).errors.id);
    }
    const response = await send({ ...valid(), listingId: Number.MAX_SAFE_INTEGER }, `/records/${Number.MAX_SAFE_INTEGER}`);
    assert.equal(response.status, 201);
    assert.equal(writes.length, 1);
  });

  it("rejects impossible dates, wrong types, lengths, enums and query values before writing", async () => {
    for (const changes of [
      { startDate: "2027-02-29" }, { startDate: "2028-02-30" },
      { startDate: "2028-13-01" }, { startDate: "2028-01-01T00:00:00Z" },
      { startDate: 20280101 }, { startDate: null }, { title: {} },
      { title: " " }, { title: "x".repeat(81) }, { status: "admin" }, { isRead: "false" },
    ]) assert.equal((await send({ ...valid(), ...changes })).status, 400);
    assert.equal((await send(valid(), "/records/12?page=oops")).status, 400);
    assert.equal(writes.length, 0);
  });

  it("rejects unexpected fields and non-object bodies without echoing names or values", async () => {
    const response = await send({ ...valid(), privateKey: "fixture-secret", ownerId: "someone-else", $set: { role: "admin" } });
    assert.equal(response.status, 400);
    const payload = await response.json();
    assert.ok(payload.errors._body);
    assert.equal(JSON.stringify(payload).includes("fixture-secret"), false);
    assert.equal(JSON.stringify(payload).includes("privateKey"), false);
    for (const value of [undefined, [], "fixture-secret"]) {
      assert.equal((await send(value)).status, 400);
    }
    assert.equal(writes.length, 0);
  });

  it("ignores unvalidated legacy fields and never forwards query values into a body write", async () => {
    const response = await send({ listingId: 2, userId: "forged-user", $set: { listingId: 3 } }, "/allowlist?listingId=4");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { listingId: 2 });
    assert.deepEqual(writes, [{ listingId: 2 }]);
    assert.equal((await send({}, "/allowlist?listingId=2")).status, 400);
  });

  it("actually guards saved-item writes before accessing the feature store", async () => {
    let reads = 0;
    const app = createApp({ accounts: { persistent: false, findById: async () => ({ user: {
      id: "owner-1", kind: "demo", authVersion: 0,
    } }) }, store: { load: async () => {
      reads += 1;
      throw new Error("should not reach data access");
    } } });
    const ownerToken = await fixtureToken(app, "owner-1");
    const appServer = await startTestServer(app);
    try {
      for (const method of ["POST", "DELETE"]) {
        const response = await fetch(`${appServer.baseUrl}/api/saved-items`, {
          method, headers: { authorization: `Bearer ${ownerToken}`, "content-type": "application/json" },
          body: JSON.stringify({ listingId: { $gt: 0 } }),
        });
        assert.equal(response.status, 400);
        assert.ok((await response.json()).errors.listingId);
      }
      assert.equal(reads, 0);
    } finally { await appServer.close(); }
  });
});

describe("Public domain errors", () => {
  it("requires existing records without exposing the lookup query", () => {
    const record = { id: 1 };
    assert.equal(requireRecord(record), record);
    for (const missing of [null, undefined]) {
      assert.throws(() => requireRecord(missing, "Booking not found."), (error) =>
        error instanceof HttpError && error.status === 404 && error.message === "Booking not found.");
    }
  });
});
