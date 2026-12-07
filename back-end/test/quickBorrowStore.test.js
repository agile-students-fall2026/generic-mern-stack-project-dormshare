import assert from "node:assert/strict";
import { describe, it } from "mocha";
import { quickBorrowStore } from "../services/quickBorrow.js";

const fields = { requesterId: "student-2", itemName: "Charger", createdAt: "2030-12-20T09:00:00.000Z" };

describe("Quick Borrow store (#213)", () => {
  it("uses the fixture data when the database has no QuickBorrowRequest model", async () => {
    const data = { quickBorrowRequests: [{ id: 3, ...fields }] };
    const store = await quickBorrowStore({ database: { models: {} }, mockDataStore: { load: async () => data } });
    assert.equal(store.persistent, false);
    const created = await store.create({ ...fields, itemName: "Cable" });
    assert.equal(created.id, 4);
    assert.deepEqual((await store.list()).map((item) => item.id), [3, 4]);
  });

  it("stores requests in MongoDB with an allocated ID when the model is registered", async () => {
    const saved = [];
    const sequences = [];
    const Model = {
      create: async (document) => { saved.push(document); return { toJSON: () => document }; },
      find: () => ({ sort: async (order) => { sequences.push(order); return saved.map((document) => ({ toJSON: () => document })); } }),
    };
    const database = { models: { QuickBorrowRequest: Model }, allocateId: async (name) => { sequences.push(name); return 9; } };
    const store = await quickBorrowStore({ database, mockDataStore: { load: async () => assert.fail("fixtures must not load") } });

    assert.equal(store.persistent, true);
    const created = await store.create(fields);
    assert.equal(created.id, 9);
    assert.deepEqual(await store.list(), [{ id: 9, ...fields }]);
    assert.deepEqual(sequences, ["quickBorrowRequest", { createdAt: -1, id: -1 }]);
  });
});
