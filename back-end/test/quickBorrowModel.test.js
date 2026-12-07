import assert from "node:assert/strict";
import mongoose from "mongoose";
import { describe, it } from "mocha";
import { createModels } from "../models/index.js";

const request = () => ({
  id: 4, requesterId: "student-2", itemName: " Charger ", neededBy: "2031-01-05",
  borrowDuration: "2 hours", approximateArea: "Library", details: "Mine broke.",
  createdAt: "2030-12-20T09:00:00.000Z",
});

async function withModel(test) {
  const connection = mongoose.createConnection();
  try {
    await test(createModels(connection).QuickBorrowRequest);
  } finally { await connection.close(); }
}

describe("QuickBorrowRequest model (#213)", () => {
  it("is registered with the contract's collection and indexes", () => withModel(async (Model) => {
    assert.ok(Model, "QuickBorrowRequest must be registered");
    assert.equal(Model.collection.collectionName, "quickBorrowRequests");
    const indexes = Model.schema.indexes();
    const has = (keys, unique) => indexes.some(([fields, options]) =>
      JSON.stringify(fields) === JSON.stringify(keys) && Boolean(options.unique) === unique);
    assert.ok(has({ id: 1 }, true));
    assert.ok(has({ requesterId: 1, createdAt: -1 }, false));
    assert.ok(has({ createdAt: -1 }, false));
  }));

  it("trims text, defaults status and neededTime, and serializes public fields only", () => withModel(async (Model) => {
    const document = new Model(request());
    await document.validate();
    const json = document.toJSON();
    assert.equal(json.itemName, "Charger");
    assert.equal(json.status, "open");
    assert.equal(json.neededTime, "");
    assert.equal(json.createdAt, "2030-12-20T09:00:00.000Z");
    for (const key of ["_id", "__v"]) assert.equal(Object.hasOwn(json, key), false);
  }));

  it("rejects invalid IDs, dates, blank text and statuses", () => withModel(async (Model) => {
    for (const changes of [
      { id: 0 }, { id: 1.5 }, { requesterId: undefined }, { itemName: "  " }, { details: undefined },
      { borrowDuration: "" }, { approximateArea: undefined }, { neededBy: "2031-02-30" },
      { neededBy: "soon" }, { status: "closed" }, { createdAt: undefined },
    ]) {
      await assert.rejects(new Model({ ...request(), ...changes }).validate(), mongoose.Error.ValidationError,
        JSON.stringify(changes));
    }
  }));
});
