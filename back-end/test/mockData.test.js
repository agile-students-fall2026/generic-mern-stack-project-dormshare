import { describe, it } from "mocha";
import { expect } from "chai";
import { createMemoryStore, emptyData } from "../services/mockData.js";
import { mockData } from "./fixtures.js";

// The in-memory store used without MongoDB (unit tests). It replaced the runtime
// Mockaroo fetch in #219.
describe("In-memory data store", () => {
  it("shares one copy of the data, so later route changes are kept", async () => {
    const store = createMemoryStore(mockData());
    const [first, second] = await Promise.all([store.load(), store.load()]);
    expect(first).to.equal(second);
    expect(first).to.deep.equal(mockData());
    first.rentals[0].status = "active";
    expect((await store.load()).rentals[0].status).to.equal("active");
  });

  it("starts empty by default and never fetches anything", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = () => { throw new Error("The store must not use the network."); };
    try {
      expect(await createMemoryStore().load()).to.deep.equal(emptyData());
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("adds the optional Quick Borrow collection", async () => {
    const payload = mockData();
    delete payload.quickBorrowRequests;
    expect((await createMemoryStore(payload).load()).quickBorrowRequests).to.deep.equal([]);
  });

  it("preserves rental handoff fields", async () => {
    const payload = mockData();
    payload.rentals[0].pickupCheck = { condition: "As described", confirmedBy: "student-2" };
    expect((await createMemoryStore(payload).load()).rentals[0].pickupCheck).to.deep.equal(payload.rentals[0].pickupCheck);
  });

  for (const [name, corrupt] of [
    ["duplicate listing IDs", (data) => data.listings.push({ ...data.listings[0] })],
    ["unknown borrowers", (data) => { data.rentals[0].borrowerId = "missing"; }],
    ["invalid rental status", (data) => { data.rentals[0].status = "unknown"; }],
    ["reviews of incomplete rentals", (data) => { data.rentals[0].status = "active"; }],
    ["invalid review ratings", (data) => { data.reviews[0].overallRating = 6; }],
    ["another sender's response message", (data) => { data.itemRequests[0].responses[0].responderId = "student-2"; }],
  ]) {
    it(`rejects ${name} before sharing records`, () => {
      const payload = mockData();
      corrupt(payload);
      expect(() => createMemoryStore(payload)).to.throw();
    });
  }
});
