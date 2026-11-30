import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import express from "express";
import { body } from "express-validator";
import mongoose from "mongoose";
import { after, before, describe, it } from "mocha";
import { loadEnvironment } from "../config.js";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { requireRecord } from "../errors.js";
import { errorHandler } from "../middleware/errorHandler.js";
import { bodyId, paramId, validateRequest } from "../middleware/validateRequest.js";
import { startTestServer } from "../test/helpers/server.js";

loadEnvironment({ directory: fileURLToPath(new URL("../", import.meta.url)) });

describe("Atlas validation and conflict responses (#200, explicit opt-in)", function () {
  this.timeout(30000);
  const collection = `test200_${randomUUID().replaceAll("-", "")}`;
  let connection;
  let Model;
  let server;
  let created = false;

  before(async () => {
    const uri = process.env.TEST_MONGODB_URI;
    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri))) {
      throw new Error("Set TEST_MONGODB_URI to a dedicated Atlas database named dormshare_test or dormshare_test_<suffix>.");
    }
    connection = await connectDatabase({ uri });
    await connection.createCollection(collection);
    created = true;
    Model = connection.model("Validation200", new mongoose.Schema({
      id: { type: Number, required: true, unique: true },
      title: { type: String, required: true, maxlength: 80 },
    }, { collection, autoCreate: false, bufferCommands: false }));
    await Model.init();
    const app = express();
    app.use(express.json());
    app.post("/records", validateRequest([
      bodyId("id"), body("title").isString().withMessage("Must be text.").bail()
        .trim().isLength({ min: 1, max: 80 }).withMessage("Use 1-80 characters."),
    ], { exactBody: true }), async (request, response) => {
      const record = await Model.create(request.validated.body);
      response.status(201).json({ id: record.id, title: record.title });
    });
    app.get("/records/:id", validateRequest([paramId()]), async (request, response) => {
      const record = requireRecord(await Model.findOne({ id: request.validated.params.id }).lean());
      response.json({ id: record.id, title: record.title });
    });
    app.use(errorHandler);
    server = await startTestServer(app);
  });

  after(async () => {
    try {
      await server?.close();
    } finally {
      try {
        if (created) await connection.collection(collection).drop().catch((error) => {
          if (error.code !== 26) throw new Error("Could not remove an isolated Atlas test collection.");
        });
      } finally { await connection?.close(); }
    }
  });

  const post = (record) => fetch(`${server.baseUrl}/records`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(record),
  });

  it("rejects invalid input before creating any Atlas records", async () => {
    for (const record of [{ id: "1", title: "Lamp" }, { id: 1, title: " " }, { id: 1, title: "Lamp", ownerId: "forged" }]) {
      const response = await post(record);
      assert.equal(response.status, 400);
      assert.ok((await response.json()).errors);
    }
    assert.equal(await Model.countDocuments(), 0);
  });

  it("maps an actual concurrent unique-index race to 409 and retains one record", async () => {
    const responses = await Promise.all([post({ id: 23, title: "Lamp" }), post({ id: 23, title: "Lamp" })]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
    assert.deepEqual(await responses.find((response) => response.status === 409).json(), {
      error: "A conflicting record already exists.",
    });
    assert.equal(await Model.countDocuments({ id: 23 }), 1);
  });

  it("distinguishes invalid IDs from a valid ID with no matching Atlas record", async () => {
    assert.equal((await fetch(`${server.baseUrl}/records/not-a-number`)).status, 400);
    const response = await fetch(`${server.baseUrl}/records/999`);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "Record not found." });
  });
});
