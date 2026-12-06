import assert from "node:assert/strict";
import { describe, it } from "mocha";
import { findListing, savedItemsStore } from "../services/savedItems.js";

const listings = [
  { id: 1, ownerId: "owner-1", title: "Lamp", status: "published" },
  { id: 2, ownerId: "owner-1", title: "Kettle", status: "paused" },
  { id: 3, ownerId: "owner-1", title: "Fan", status: "published" },
];
const fixtureApp = () => ({ locals: { database: { models: {} }, mockDataStore: { load: async () => ({ listings }) } } });

describe("Saved items store (#215)", () => {
  it("keeps saves in memory without the SavedItem model and lists only published listings", async () => {
    const store = savedItemsStore(fixtureApp());
    assert.equal(store.persistent, false);
    assert.equal(await store.add("student-2", 1), true);
    assert.equal(await store.add("student-2", 1), false);
    await store.add("student-2", 2);
    assert.deepEqual((await store.list("student-2")).map((item) => item.id), [1]);
    assert.deepEqual(await store.list("student-3"), []);
    await store.remove("student-2", 1);
    await store.remove("student-2", 1);
    assert.deepEqual(await store.list("student-2"), []);
  });

  it("shares one memory map between requests when the router passes it in", async () => {
    const memory = new Map();
    await savedItemsStore(fixtureApp(), memory).add("student-2", 3);
    assert.deepEqual((await savedItemsStore(fixtureApp(), memory).list("student-2")).map((item) => item.id), [3]);
  });

  it("stores saves in MongoDB and reads published listings from the Listing model", async () => {
    const rows = [];
    const SavedItem = {
      create: async (row) => {
        if (rows.some((item) => item.userId === row.userId && item.listingId === row.listingId)) {
          throw Object.assign(new Error("duplicate"), { code: 11000 });
        }
        rows.push(row);
      },
      find: (filter) => ({ select: () => ({ lean: async () => rows.filter((row) => row.userId === filter.userId) }) }),
      deleteOne: async (filter) => {
        const index = rows.findIndex((row) => row.userId === filter.userId && row.listingId === filter.listingId);
        if (index >= 0) rows.splice(index, 1);
      },
    };
    const queries = [];
    const Listing = { find: (filter) => ({ sort: async () => {
      queries.push(filter);
      return listings.filter((item) => filter.id.$in.includes(item.id) && item.status === filter.status);
    } }) };
    const app = { locals: { database: { models: { SavedItem, Listing } }, mockDataStore: { load: async () => assert.fail("fixtures must not load") } } };
    const store = savedItemsStore(app);

    assert.equal(store.persistent, true);
    assert.equal(await store.add("student-2", 1), true);
    assert.equal(await store.add("student-2", 1), false, "a duplicate save is not an error");
    await store.add("student-2", 2);
    assert.deepEqual((await store.list("student-2")).map((item) => item.id), [1]);
    assert.deepEqual(queries.at(-1), { id: { $in: [1, 2] }, status: "published" });
    await store.remove("student-2", 1);
    assert.deepEqual((await store.list("student-2")).map((item) => item.id), []);
  });

  it("rethrows database errors other than a duplicate save", async () => {
    const SavedItem = { create: async () => { throw Object.assign(new Error("down"), { code: 50 }); } };
    const store = savedItemsStore({ locals: { database: { models: { SavedItem } } } });
    await assert.rejects(store.add("student-2", 1), { message: "down" });
  });

  it("finds one listing in either store", async () => {
    assert.equal((await findListing(fixtureApp(), 2)).title, "Kettle");
    assert.equal(await findListing(fixtureApp(), 99), null);
    const Listing = { findOne: (filter) => ({ lean: async () => listings.find((item) => item.id === filter.id) ?? null }) };
    const app = { locals: { database: { models: { Listing } } } };
    assert.equal((await findListing(app, 3)).title, "Fan");
  });
});
