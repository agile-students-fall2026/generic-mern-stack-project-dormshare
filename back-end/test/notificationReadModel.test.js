import assert from "node:assert/strict";
import mongoose from "mongoose";
import { describe, it } from "mocha";
import { createModels } from "../models/index.js";

async function withModel(test) {
  const connection = mongoose.createConnection();
  try {
    await test(createModels(connection).NotificationRead);
  } finally { await connection.close(); }
}

describe("NotificationRead model (#217)", () => {
  it("is registered with the contract's collection and unique compound key", () => withModel(async (NotificationRead) => {
    assert.ok(NotificationRead, "NotificationRead must be registered");
    assert.equal(NotificationRead.collection.collectionName, "notificationReads");
    assert.ok(NotificationRead.schema.indexes().some(([fields, options]) =>
      JSON.stringify(fields) === JSON.stringify({ userId: 1, notificationId: 1 }) && options.unique));
    assert.equal(NotificationRead.schema.path("id"), undefined, "a read marker has no public ID");
  }));

  it("defaults readAt and serializes without internal fields", () => withModel(async (NotificationRead) => {
    const document = new NotificationRead({ userId: "student-2", notificationId: "rental-7-confirmed" });
    await document.validate();
    assert.ok(document.readAt instanceof Date);
    const json = document.toJSON();
    assert.equal(json.userId, "student-2");
    assert.equal(json.notificationId, "rental-7-confirmed");
    for (const key of ["_id", "__v"]) assert.equal(Object.hasOwn(json, key), false);
  }));

  it("rejects missing, blank or oversized keys", () => withModel(async (NotificationRead) => {
    for (const fields of [
      { notificationId: "rental-7-confirmed" }, { userId: "student-2" },
      { userId: "  ", notificationId: "rental-7-confirmed" }, { userId: "student-2", notificationId: "  " },
      { userId: "x".repeat(101), notificationId: "rental-7-confirmed" },
      { userId: "student-2", notificationId: "x".repeat(201) },
    ]) {
      await assert.rejects(new NotificationRead(fields).validate(), mongoose.Error.ValidationError, JSON.stringify(fields));
    }
  }));

  it("keeps the marker's identity immutable", () => withModel(async (NotificationRead) => {
    const document = new NotificationRead({ userId: "student-2", notificationId: "rental-7-confirmed" });
    document.$isNew = false;
    document.set("userId", "owner-1");
    document.set("notificationId", "rental-8-confirmed");
    assert.equal(document.userId, "student-2");
    assert.equal(document.notificationId, "rental-7-confirmed");
  }));
});
