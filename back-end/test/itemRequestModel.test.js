import assert from "node:assert/strict";
import mongoose from "mongoose";
import { after, before, describe, it } from "mocha";
import { createModels } from "../models/index.js";

describe("ItemRequest model (#212)", () => {
  let connection;
  let ItemRequest;

  before(() => {
    connection = mongoose.createConnection();
    ({ ItemRequest } = createModels(connection));
  });

  after(async () => { await connection.close(); });

  const valid = () => ({
    id: 1, requesterId: "student-2", itemName: "Desk lamp", neededBy: "2099-01-10", neededUntil: "2099-01-12",
    approximateArea: "Library", targetPrice: null, details: "", status: "open",
    responses: [{ responderId: "owner-1", conversationId: 1, messageIds: [1, 2] }],
    createdAt: "2026-10-30T09:00:00Z",
  });

  const invalid = async (changes, path) => {
    const error = await new ItemRequest({ ...valid(), ...changes }).validate().then(() => null, (caught) => caught);
    assert.ok(error?.errors?.[path] ?? Object.keys(error?.errors ?? {}).some((key) => key.startsWith(path)),
      `expected ${path} to be invalid`);
  };

  it("is registered once, with the contract's indexes", () => {
    assert.equal(createModels(connection).ItemRequest, ItemRequest);
    const indexes = ItemRequest.schema.indexes();
    assert.ok(indexes.some(([keys, options]) => keys.id === 1 && options.unique));
    assert.ok(indexes.some(([keys]) => keys.status === 1 && keys.createdAt === -1));
    assert.ok(indexes.some(([keys]) => keys.requesterId === 1 && keys.createdAt === -1));
  });

  it("keeps the existing API shape, with embedded response references and no private fields", async () => {
    const itemRequest = new ItemRequest(valid());
    await itemRequest.validate();
    assert.deepEqual(itemRequest.toJSON(), valid());
  });

  it("defaults to an open request with no target price, details or responses", async () => {
    const { targetPrice, details, status, responses, ...required } = valid();
    const itemRequest = new ItemRequest(required);
    await itemRequest.validate();
    assert.equal(itemRequest.targetPrice, null);
    assert.equal(itemRequest.details, "");
    assert.equal(itemRequest.status, "open");
    assert.deepEqual(itemRequest.toJSON().responses, []);
  });

  it("rejects missing, oversized and out-of-range fields", async () => {
    await invalid({ itemName: "" }, "itemName");
    await invalid({ itemName: "x".repeat(101) }, "itemName");
    await invalid({ approximateArea: "x".repeat(101) }, "approximateArea");
    await invalid({ details: "x".repeat(1001) }, "details");
    await invalid({ targetPrice: -1 }, "targetPrice");
    await invalid({ targetPrice: Infinity }, "targetPrice");
    await invalid({ status: "pending" }, "status");
    await invalid({ id: 0 }, "id");
    await invalid({ createdAt: "yesterday" }, "createdAt");
  });

  it("rejects impossible or reversed dates", async () => {
    await invalid({ neededBy: "2099-02-30" }, "neededBy");
    await invalid({ neededUntil: "2099-01-10" }, "neededUntil");
    await invalid({ neededUntil: "2099-01-09" }, "neededUntil");
  });

  it("rejects empty responses and responses from the requester", async () => {
    await invalid({ responses: [{ responderId: "owner-1", conversationId: 1, messageIds: [] }] }, "responses");
    await invalid({ responses: [{ responderId: "owner-1", conversationId: 0, messageIds: [1] }] }, "responses");
    await invalid({ responses: [{ responderId: "student-2", conversationId: 1, messageIds: [1] }] }, "responses");
  });
});
