import { afterEach, beforeEach, describe, it } from "mocha";
import { expect } from "chai";
import { createTestApp, fixtureToken } from "./helpers/app.js";
import { createMemoryStore } from "../services/mockData.js";
import { mockData } from "./fixtures.js";
import { startTestServer } from "./helpers/server.js";
import { validateMockData } from "../../shared/validateMockData.mjs";

describe("Permanent listing deletion", () => {
  let data, app, server, owner, borrower;
  beforeEach(async () => {
    data = mockData();
    app = createTestApp({ store: createMemoryStore(data) });
    data = await app.locals.mockDataStore.load();
    owner = await fixtureToken(app, "owner-1");
    borrower = await fixtureToken(app, "student-2");
    server = await startTestServer(app);
  });
  afterEach(async () => { await server?.close(); });
  const api = async (method, path, token = owner, body) => {
    const response = await fetch(`${server.baseUrl}/api${path}`, { method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  };
  for (const status of ["draft", "paused", "published"]) it(`removes a ${status} record and retains private history`, async () => {
    data.listings[0].status = status;
    const history = structuredClone({ conversations: data.conversations, reviews: data.reviews });
    expect((await api("DELETE", "/listings/1")).status).to.equal(204);
    expect(data.listings).to.have.length(0);
    expect(data.rentals[0]).to.include({ listingTitle: "Desk lamp", listingDeleted: true });
    expect({ conversations: data.conversations, reviews: data.reviews }).to.deep.equal(history);
    const bootstrap = await api("GET", "/mock-data");
    validateMockData(bootstrap.body);
    expect(bootstrap.body.rentals).to.have.length(1);
    expect(bootstrap.body.reviews).to.have.length(1);
    expect(bootstrap.body.listings).to.have.length(0);
    expect((await api("GET", "/bookings/101", borrower)).body.listingTitle).to.equal("Desk lamp");
  });
  for (const status of ["requested", "confirmed", "active", "extension_requested"]) it(`blocks ${status} obligations without changes`, async () => {
    data.rentals[0].status = status;
    const before = structuredClone(data);
    const result = await api("DELETE", "/listings/1");
    expect(result.status).to.equal(409);
    expect(result.body.error).to.match(/resolve.*rental/i);
    expect(data).to.deep.equal(before);
  });
  for (const status of ["completed", "declined", "cancelled"]) it(`allows ${status} history`, async () => {
    data.rentals[0].status = status;
    expect((await api("DELETE", "/listings/1")).status).to.equal(204);
  });
  it("enforces authentication, ownership and IDs", async () => {
    expect((await api("DELETE", "/listings/1", null)).status).to.equal(401);
    expect((await api("DELETE", "/listings/1", borrower)).status).to.equal(403);
    for (const id of ["missing", "0", "01", "999"]) expect((await api("DELETE", `/listings/${id}`)).status).to.equal(404);
    expect(data.listings).to.have.length(1);
  });
  it("does not reuse a deleted highest fixture ID", async () => {
    expect((await api("DELETE", "/listings/1")).status).to.equal(204);
    const created = await api("POST", "/listings", owner, { title: "Chair", category: "Study supplies", description: "A chair.", price: 1, rentalTerms: "Return clean." });
    expect(created.status).to.equal(201);
    expect(created.body.id).to.equal(2);
  });
  it("does not reuse IDs from imported deleted-listing history", async () => {
    data.listings.splice(0);
    Object.assign(data.rentals[0], { listingId: 9, listingTitle: "Deleted item", listingDeleted: true });
    const created = await api("POST", "/listings", owner, { title: "Chair", category: "Study supplies", description: "A chair.", price: 1, rentalTerms: "Return clean." });
    expect(created.status).to.equal(201);
    expect(created.body.id).to.equal(10);
  });
  it("keeps marked terminal history valid and rejects unrelated or active orphans", () => {
    data.listings = [];
    const rental = data.rentals[0];
    expect(() => validateMockData(data)).to.throw();
    Object.assign(rental, { listingTitle: "Desk lamp", listingDeleted: true });
    expect(() => validateMockData(data)).not.to.throw();
    rental.status = "active";
    expect(() => validateMockData(data)).to.throw();
    rental.status = "completed";
    rental.ownerId = "missing-user";
    expect(() => validateMockData(data)).to.throw();
  });
  it("serializes fixture requests with deletion without an orphan obligation", async () => {
    const results = await Promise.all([
      api("DELETE", "/listings/1"),
      api("POST", "/bookings", borrower, { listingId: 1, startDate: "2098-01-01", endDate: "2098-01-03" }),
    ]);
    const [deleted, requested] = results.map((result) => result.status);
    expect([[204, 404], [409, 201]]).to.deep.include([deleted, requested]);
    expect(data.rentals.some((rental) => rental.status === "requested") && !data.listings.length).to.equal(false);
  });
  it("uses the title in owner and renter summaries and keeps existing chats usable", async () => {
    await api("DELETE", "/listings/1");
    const owned = await api("GET", "/owner/dashboard?search=lamp");
    const borrowed = await api("GET", "/rentals/mine", borrower);
    for (const rental of [owned.body.rentals[0], borrowed.body[0]]) expect(rental).to.include({ listingTitle: "Desk lamp", listingDeleted: true });
    const chat = await api("GET", "/conversations/1", borrower);
    expect(chat.status).to.equal(200);
    expect(chat.body.messages).to.have.length(1);
  });
  it("cleans the committed photo and still succeeds when the provider fails", async () => {
    const image = "/uploads/listings/" + "a".repeat(32) + ".webp";
    data.listings[0].image = image;
    const removed = [];
    app.locals.listingPhotos.remove = async (url) => { removed.push(url); throw new Error("synthetic provider failure"); };
    expect((await api("DELETE", "/listings/1")).status).to.equal(204);
    expect(data.listings).to.have.length(0);
    expect(removed).to.deep.equal([image]);
  });
  it("cleans an uncommitted concurrent upload and never restores the deleted record", async () => {
    let saved, finish;
    const started = new Promise((resolve) => { saved = resolve; });
    const result = new Promise((resolve) => { finish = resolve; });
    const removed = [];
    const image = "/uploads/listings/" + "b".repeat(32) + ".webp";
    app.locals.listingPhotos.save = async () => { saved(); return result; };
    app.locals.listingPhotos.remove = async (url) => { removed.push(url); };
    const body = new FormData();
    body.set("photo", new Blob(["synthetic photo"], { type: "image/png" }), "photo.png");
    const upload = fetch(`${server.baseUrl}/api/listings/1/photo`, { method: "PUT", headers: { authorization: `Bearer ${owner}` }, body });
    await started;
    expect((await api("DELETE", "/listings/1")).status).to.equal(204);
    finish(image);
    expect((await upload).status).to.equal(404);
    expect(removed).to.include(image);
    expect(data.listings).to.have.length(0);
  });

});
