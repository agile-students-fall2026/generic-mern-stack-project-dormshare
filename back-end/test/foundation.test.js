
import { afterEach, beforeEach, describe, it } from "mocha";
import { expect } from "chai";
import { createTestApp as createApp, fixtureToken } from "./helpers/app.js";
import { currentUser } from "../middleware/currentUser.js";
import { errorHandler } from "../middleware/errorHandler.js";
import { createMemoryStore } from "../services/mockData.js";
import { mockData } from "./fixtures.js";
import { startTestServer } from "./helpers/server.js";

describe("Backend foundation", () => {
  let app;
  let server;
  let store;
  let ownerToken;

  beforeEach(async () => {
    store = createMemoryStore(mockData());
    app = createApp({ store });
    ownerToken = await fixtureToken(app, "owner-1");
    server = await startTestServer(app);
  });

  afterEach(async () => { await server?.close(); });

  it("serves health without loading shared data", async () => {
    store.load = async () => { throw new Error("Data is unavailable."); };
    const response = await fetch(`${server.baseUrl}/api/health`);
    expect(response.status).to.equal(200);
    expect(await response.json()).to.deep.equal({ status: "ok" });
  });

  it("serves the shared payload and later route changes", async () => {
    expect(app.locals.mockDataStore).to.equal(store);
    const response = await fetch(`${server.baseUrl}/api/mock-data`, { headers: { authorization: `Bearer ${ownerToken}` } });
    expect(response.status).to.equal(200);
    // Quick Borrow requests load through the requests board since #213 (#219).
    const { quickBorrowRequests, ...shared } = mockData();
    expect(await response.json()).to.deep.equal(shared);

    const data = await app.locals.mockDataStore.load();
    data.rentals[0].status = "active";
    const updated = await fetch(`${server.baseUrl}/api/mock-data`, { headers: { authorization: `Bearer ${ownerToken}` } });
    expect((await updated.json()).rentals[0].status).to.equal("active");
  });

  it("hides other students' item request responses from the shared payload", async () => {
    const data = await app.locals.mockDataStore.load();
    const reply = (responderId, conversationId) => ({ responderId, conversationId, messageIds: [conversationId] });
    const [others] = data.itemRequests;
    const mine = { ...others, id: 2, requesterId: "owner-1" };
    data.itemRequests.push(mine);
    data.users.push({ id: "student-3", name: "Another student" });
    for (const [id, participantIds, senderId] of [
      [7, ["student-2", "student-3"], "student-3"],
      [8, ["student-2", "owner-1"], "owner-1"],
      [9, ["owner-1", "student-2"], "student-2"],
      [10, ["owner-1", "student-3"], "student-3"],
    ]) data.conversations.push({ id, listingId: 1, participantIds,
      messages: [{ id, senderId, type: "text", text: "Synthetic response", sentAt: "2026-11-01T09:00:00Z" }],
    });
    others.responses = [reply("student-3", 7), reply("owner-1", 8)];
    mine.responses = [reply("student-2", 9), reply("student-3", 10)];
    const stored = JSON.stringify(data.itemRequests);

    const body = await (await fetch(`${server.baseUrl}/api/mock-data`, { headers: { authorization: `Bearer ${ownerToken}` } })).json();

    expect(body.itemRequests[0].responses).to.deep.equal([reply("owner-1", 8)]);
    expect(body.itemRequests[1].responses).to.deep.equal(mine.responses);
    expect(JSON.stringify(data.itemRequests)).to.equal(stored, "the stored requests are not changed");
  });

  it("sends signed-out visitors only the owners of the listings they can see (#219)", async () => {
    const data = await app.locals.mockDataStore.load();
    data.users.push({ id: "student-3", name: "Another student" });
    const body = await (await fetch(`${server.baseUrl}/api/mock-data`)).json();
    const owners = [...new Set(body.listings.map((listing) => listing.ownerId))];
    expect(body.users.map((user) => user.id).sort()).to.deep.equal(owners.sort());
    expect(body.users.some((user) => user.id === "student-3")).to.equal(false);
  });

  it("sends only your own item requests and the ones you responded to (#219)", async () => {
    const data = await app.locals.mockDataStore.load();
    const [answered] = data.itemRequests;
    data.users.push({ id: "student-3", name: "Another student" });
    data.itemRequests.push(
      { ...answered, id: 2, requesterId: "owner-1", responses: [] },
      { ...answered, id: 3, requesterId: "student-3", responses: [] },
    );
    const body = await (await fetch(`${server.baseUrl}/api/mock-data`, { headers: { authorization: `Bearer ${ownerToken}` } })).json();
    expect(body.itemRequests.map((item) => item.id)).to.deep.equal([1, 2]);
  });

  it("leaves out reviews that don't match a completed booking sent with them (#219)", async () => {
    const data = await app.locals.mockDataStore.load();
    data.reviews.push({ ...data.reviews[0], id: 2, reviewerId: "student-9" });
    const body = await (await fetch(`${server.baseUrl}/api/mock-data`, { headers: { authorization: `Bearer ${ownerToken}` } })).json();
    expect(body.reviews.map((review) => review.id)).to.deep.equal([1]);
  });

  for (const [status, message] of [
    [502, "Could not load mock data."],
    [503, "Mock data is not configured."],
    [500, "An unexpected error occurred."],
  ]) {
    it(`returns safe JSON for a ${status} error`, async () => {
      store.load = async () => { throw Object.assign(new Error("private-key and internal details"), { status }); };
      const response = await fetch(`${server.baseUrl}/api/mock-data`);
      expect(response.status).to.equal(status);
      expect(await response.json()).to.deep.equal({ error: message });
    });
  }

  it("returns JSON for an unknown API route", async () => {
    const response = await fetch(`${server.baseUrl}/api/missing`);
    expect(response.status).to.equal(404);
    expect(await response.json()).to.deep.equal({ error: "API route not found." });
  });

  it("rejects malformed JSON before routing", async () => {
    const response = await fetch(`${server.baseUrl}/api/mock-data`, {
      method: "POST", headers: { "content-type": "application/json" }, body: '{"private":',
    });
    expect(response.status).to.equal(400);
    expect(await response.json()).to.deep.equal({ error: "Invalid JSON." });
  });

  it("rejects oversized JSON bodies", async () => {
    const response = await fetch(`${server.baseUrl}/api/mock-data`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ data: "x".repeat(110000) }),
    });
    expect(response.status).to.equal(413);
    expect(await response.json()).to.deep.equal({ error: "Request body too large." });
  });

  for (const [name, headers] of [
    ["charset", { "content-type": "application/json; charset=iso-8859-1" }],
    ["content encoding", { "content-type": "application/json", "content-encoding": "unsupported" }],
  ]) {
    it(`returns safe 415 JSON for an unsupported ${name}`, async () => {
      const response = await fetch(`${server.baseUrl}/api/mock-data`, {
        method: "POST", headers, body: JSON.stringify({ private: "request details" }),
      });
      expect(response.status).to.equal(415);
      expect(await response.json()).to.deep.equal({ error: "Unsupported request encoding." });
    });
  }
});

describe("Optional identity and error middleware", () => {
  it("leaves identity unset regardless of a client identity header", async () => {
    const request = {
      currentUserId: "student-2",
      get: (header) => header === "x-user-id" ? "student-2" : undefined,
    };
    let continued = false;

    await currentUser(request, {}, () => { continued = true; });

    expect(request.currentUserId).to.equal(undefined);
    expect(request.authenticatedUserId).to.equal(undefined);
    expect(continued).to.equal(true);
  });

  it("delegates errors when response headers were already sent", () => {
    const error = new Error("Connection failed.");
    let delegated;
    errorHandler(error, {}, { headersSent: true }, (value) => { delegated = value; });
    expect(delegated).to.equal(error);
  });
});
