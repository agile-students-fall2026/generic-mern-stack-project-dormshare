import assert from "node:assert/strict";
import express from "express";
import mongoose from "mongoose";
import { after, before, describe, it } from "mocha";
import { HttpError } from "../errors.js";
import { DatabaseError } from "../database/connection.js";
import { errorHandler } from "../middleware/errorHandler.js";
import { startTestServer } from "./helpers/server.js";

describe("Safe database and domain error responses (#200)", () => {
  let server;
  let failure;
  const secret = "fixture-password mongodb+srv://private-host/private-db";

  before(async () => {
    const app = express();
    app.get("/failure", async () => { throw failure; });
    app.use(errorHandler);
    server = await startTestServer(app);
  });
  after(async () => { await server?.close(); });

  async function expectError(error, status, message) {
    failure = error;
    const response = await fetch(`${server.baseUrl}/failure`);
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: message });
  }

  it("maps duplicate-key races without disclosing values, index names or collection names", async () => {
    const error = new mongoose.mongo.MongoServerError({ message: secret, code: 11000,
      keyValue: { email: "private@nyu.edu" }, keyPattern: { email: 1 } });
    await expectError(error, 409, "A conflicting record already exists.");
  });

  it("hides schema validator messages and failed cast values", async () => {
    const Model = mongoose.model("Validation200Offline", new mongoose.Schema({
      id: Number, passwordHash: { type: String, required: [true, secret] },
    }));
    try {
      const error = await new Model({ id: "private-value" }).validate().catch((failure) => failure);
      assert.ok(error instanceof mongoose.Error.ValidationError);
      await expectError(error, 400, "Invalid request data.");
      await expectError(new mongoose.Error.CastError("Number", secret, "id"), 400, "Invalid request data.");
    } finally { mongoose.deleteModel("Validation200Offline"); }
  });

  it("hides queries in missing-document errors and handles concurrent document changes", async () => {
    await expectError(new mongoose.Error.DocumentNotFoundError({ passwordHash: secret }), 404, "Record not found.");
    const document = { _doc: { _id: secret } };
    await expectError(new mongoose.Error.VersionError(document, 1, ["privateField"]), 409, "Record changed. Reload and try again.");
  });

  it("maps connection failures and mid-request timeouts to safe 503 responses", async () => {
    for (const error of [
      new DatabaseError(), new mongoose.Error.MongooseServerSelectionError(secret),
      new mongoose.mongo.MongoNetworkError(secret), new mongoose.mongo.MongoNotConnectedError(secret),
      new mongoose.mongo.MongoServerSelectionError(secret, {}),
      new mongoose.mongo.MongoServerClosedError(secret), new mongoose.mongo.MongoTopologyClosedError(secret),
      new mongoose.mongo.MongoOperationTimeoutError(secret),
    ]) await expectError(error, 503, "Database is temporarily unavailable.");
  });

  it("preserves deliberate domain messages, field errors and Retry-After", async () => {
    for (const [status, message] of [
      [401, "Sign in to continue."], [403, "You cannot modify this record."],
      [404, "Booking not found."], [409, "You have already reviewed this participant."],
    ]) await expectError(new HttpError(status, message), status, message);
    failure = new HttpError(429, "Try again later.", { errors: { email: "Please wait." }, retryAfter: 60 });
    const response = await fetch(`${server.baseUrl}/failure`);
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("Retry-After"), "60");
    assert.deepEqual(await response.json(), { error: "Try again later.", errors: { email: "Please wait." } });
  });

  it("does not trust arbitrary error messages or status values", async () => {
    await expectError(Object.assign(new Error(secret), { status: 400, errors: { email: secret } }), 500, "An unexpected error occurred.");
    await expectError(new mongoose.mongo.MongoServerError({ message: secret, code: 8000 }), 500, "An unexpected error occurred.");
  });
});
