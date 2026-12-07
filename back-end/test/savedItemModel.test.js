import assert from "node:assert/strict";
import mongoose from "mongoose";
import { describe, it } from "mocha";
import { createModels } from "../models/index.js";

async function withModel(test) {
  const connection = mongoose.createConnection();
  try {
    await test(createModels(connection).SavedItem);
  } finally { await connection.close(); }
}

describe("SavedItem model (#215)", () => {
  it("is registered with the contract's collection and unique compound key", () => withModel(async (SavedItem) => {
    assert.ok(SavedItem, "SavedItem must be registered");
    assert.equal(SavedItem.collection.collectionName, "savedItems");
    assert.ok(SavedItem.schema.indexes().some(([fields, options]) =>
      JSON.stringify(fields) === JSON.stringify({ userId: 1, listingId: 1 }) && options.unique));
    assert.equal(SavedItem.schema.path("id"), undefined, "a saved item has no public ID");
  }));

  it("defaults createdAt and serializes without internal fields", () => withModel(async (SavedItem) => {
    const document = new SavedItem({ userId: "student-2", listingId: 3 });
    await document.validate();
    assert.ok(document.createdAt instanceof Date);
    const json = document.toJSON();
    assert.equal(json.userId, "student-2");
    assert.equal(json.listingId, 3);
    for (const key of ["_id", "__v"]) assert.equal(Object.hasOwn(json, key), false);
  }));

  it("rejects missing or invalid users and listing IDs", () => withModel(async (SavedItem) => {
    for (const fields of [
      { listingId: 3 }, { userId: "student-2" }, { userId: "  ", listingId: 3 },
      { userId: "student-2", listingId: 0 }, { userId: "student-2", listingId: 1.5 },
      { userId: "student-2", listingId: "abc" }, { userId: "x".repeat(101), listingId: 3 },
    ]) {
      await assert.rejects(new SavedItem(fields).validate(), mongoose.Error.ValidationError, JSON.stringify(fields));
    }
  }));
});
