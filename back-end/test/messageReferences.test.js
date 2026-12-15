import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "mocha";
import { createTestApp, fixtureToken } from "./helpers/app.js";
import { startTestServer } from "./helpers/server.js";
import { mockData } from "./fixtures.js";
import { validateMockData } from "../../shared/validateMockData.mjs";
import { prepareFixtures } from "../seed/prepare.js";
import { demoFixtures } from "../seed/fixtures.js";

describe("Direct chats and message references (#253)", () => {
  let app, data, server;
  beforeEach(async () => {
    data = mockData();
    data.users.push({ id: "outsider", name: "Outsider" });
    app = createTestApp({ store: { load: async () => data } });
    server = await startTestServer(app);
  });
  afterEach(async () => { await server?.close(); });
  async function as(user, method, path, body) {
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method, headers: { authorization: `Bearer ${await fixtureToken(app, user)}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }
  const quick = { type: "quick", id: 1 };
  const start = () => as("owner-1", "POST", "/conversations", { participantId: "student-2", reference: quick });

  it("opens one direct chat without a listing or automatic message, including concurrent retries", async () => {
    const results = await Promise.all([start(), start(), start()]);
    assert.deepEqual(results.map((item) => item.status).sort(), [200, 200, 201]);
    assert.equal(new Set(results.map((item) => item.body.id)).size, 1);
    assert.equal(results[0].body.listingId, null);
    assert.deepEqual(results[0].body.messages, []);
    assert.equal(data.conversations.length, 2, "the listing chat remains separate");
    const bootstrap = await as("owner-1", "GET", "/mock-data");
    validateMockData(bootstrap.body);
  });

  it("validates source shape and its actual requester before creating anything", async () => {
    for (const body of [
      { participantId: "outsider", reference: quick },
      { participantId: "student-2", reference: { type: "quick", id: 999 } },
      { participantId: "student-2", reference: { type: "quick", id: "1" } },
      { participantId: "student-2", reference: { ...quick, title: "Forged" } },
      { participantId: "student-2", reference: { type: "listing", id: 1 } },
      { participantId: "owner-1", reference: quick },
    ]) assert.ok([400, 409].includes((await as("owner-1", "POST", "/conversations", body)).status));
    assert.equal(data.conversations.length, 1);
  });

  it("returns server-authored draft cards, persists identity only, and both participants read the card", async () => {
    const chat = (await start()).body;
    const path = `/conversations/${chat.id}`;
    const card = (await as("owner-1", "POST", `${path}/reference`, { reference: quick })).body;
    assert.deepEqual(card, { ...quick, available: true, title: "Charger", href: "/requests-board?focus=quick-1#quick-1" });
    const sent = await as("owner-1", "POST", `${path}/messages`, { text: "I can help", reference: quick, senderId: "outsider" });
    assert.equal(sent.status, 201);
    assert.deepEqual(sent.body.reference, card);
    assert.equal(sent.body.senderId, "owner-1");
    assert.deepEqual(data.conversations.at(-1).messages[0].reference, quick);
    for (const user of ["owner-1", "student-2"]) {
      const read = (await as(user, "GET", path)).body;
      const people = (await as(user, "GET", `${path}/participants`)).body;
      assert.deepEqual(people, [{ id: "owner-1", name: "Item owner" }, { id: "student-2", name: "Item borrower" }]);
      assert.deepEqual(read.messages[0], sent.body);
      const inbox = (await as(user, "GET", "/conversations")).body;
      assert.deepEqual(inbox.find((item) => item.id === chat.id).messages[0].reference, card);
    }
    assert.equal((await as("outsider", "GET", `${path}/participants`)).status, 403);
    assert.equal((await as("outsider", "POST", `${path}/reference`, { reference: quick })).status, 403);
    assert.equal((await as("outsider", "POST", `${path}/messages`, { text: "No", reference: quick })).status, 403);
  });

  it("keeps text-only replies free of references and denies offers in direct chats", async () => {
    const chat = (await start()).body;
    const path = `/conversations/${chat.id}`;
    const sent = await as("owner-1", "POST", `${path}/messages`, { text: "Card removed" });
    assert.equal(sent.status, 201);
    assert.equal(Object.hasOwn(sent.body, "reference"), false);
    assert.equal((await as("owner-1", "POST", `${path}/offers`, {
      totalPrice: 0, startDate: "2099-01-01", endDate: "2099-01-02",
    })).status, 409);
    const report = await as("owner-1", "POST", "/reports", {
      conversationId: chat.id, reason: "Other", description: "Direct chat report",
    });
    assert.equal(report.status, 201);
    assert.equal(report.body.listingId, "");
  });

  it("rejects forged, malformed and unrelated message references before writing", async () => {
    const chat = (await start()).body;
    data.quickBorrowRequests.push({ ...data.quickBorrowRequests[0], id: 2, requesterId: "outsider" });
    for (const reference of [null, [], { type: "quick", id: "1" }, { type: "private", id: 1 },
      { ...quick, title: "Forged title" }, { type: "quick", id: 2 }]) {
      const result = await as("owner-1", "POST", `/conversations/${chat.id}/messages`, { text: "No write", reference });
      assert.ok([400, 409].includes(result.status));
    }
    assert.deepEqual(data.conversations.at(-1).messages, []);
    assert.equal((await as("owner-1", "POST", "/item-requests/1/responses", {
      listingId: 1, message: "No string booleans", includeReference: "false",
    })).status, 400);
  });

  it("hides closed/deleted sources on reads, rejects new attachments and keeps existing text", async () => {
    const chat = (await start()).body;
    const path = `/conversations/${chat.id}`;
    await as("owner-1", "POST", `${path}/messages`, { text: "Existing text", reference: quick });
    for (const unavailable of [() => { data.quickBorrowRequests[0].status = "closed"; }, () => { data.quickBorrowRequests = []; }]) {
      unavailable();
      const read = (await as("student-2", "GET", path)).body;
      assert.deepEqual(read.messages[0].reference, { ...quick, available: false });
      assert.equal(read.messages[0].text, "Existing text");
      assert.equal((await as("owner-1", "POST", `${path}/messages`, { text: "New", reference: quick })).status, 409);
      assert.equal(data.conversations.at(-1).messages.length, 1);
    }
  });

  it("does not expose paused listing titles or images through sent references", async () => {
    const reference = { type: "listing", id: 1 };
    data.listings[0].image = "https://example.test/lamp.jpg";
    const sent = await as("owner-1", "POST", "/conversations/1/messages", { text: "The lamp", reference });
    assert.equal(sent.body.reference.image, data.listings[0].image);
    data.listings[0].status = "paused";
    const bootstrap = (await as("student-2", "GET", "/mock-data")).body;
    assert.deepEqual(bootstrap.conversations[0].messages.at(-1).reference, { ...reference, available: false });
    assert.equal((await as("owner-1", "POST", "/conversations/1/messages", { text: "Again", reference })).status, 409);
  });

  it("keeps an uploaded listing photo on sent references but rejects look-alike paths (#290)", async () => {
    const reference = { type: "listing", id: 1 };
    data.listings[0].image = "/uploads/listings/0123456789abcdef0123456789abcdef.webp";
    const sent = await as("owner-1", "POST", "/conversations/1/messages", { text: "The lamp", reference });
    assert.equal(sent.body.reference.image, data.listings[0].image);
    for (const image of ["/uploads/listings/../x.webp", "/uploads/listings/abc.webp", "/uploads/other/0123456789abcdef0123456789abcdef.webp"]) {
      data.listings[0].image = image;
      const again = await as("owner-1", "POST", "/conversations/1/messages", { text: "Again", reference });
      assert.equal(again.body.reference.image, undefined, image);
    }
  });

  it("carries the item request context through message/offer responses and honors removal", async () => {
    Object.assign(data.itemRequests[0], { neededBy: "2099-01-01", neededUntil: "2099-01-02" });
    const result = await as("owner-1", "POST", "/item-requests/1/responses", { listingId: 1, message: "Mine is free", totalPrice: 0 });
    assert.equal(result.status, 201);
    assert.ok(result.body.conversation.messages.slice(-2).every((message) => message.reference?.type === "item"));
    const removed = await as("owner-1", "POST", "/item-requests/1/responses", { listingId: 1, message: "No card", includeReference: false });
    assert.equal(removed.status, 201);
    assert.equal(removed.body.conversation.messages.at(-1).reference, undefined);
  });

  it("records an item-reference chat message on its request, but not the requester's reply", async () => {
    const reference = { type: "item", id: 1 };
    const chat = (await as("owner-1", "POST", "/conversations", { participantId: "student-2", reference })).body;
    const sent = await as("owner-1", "POST", `/conversations/${chat.id}/messages`, { text: "I can help", reference });
    assert.equal(sent.status, 201);
    assert.deepEqual(data.itemRequests[0].responses.at(-1), { responderId: "owner-1", conversationId: chat.id, messageIds: [sent.body.id] });
    const before = structuredClone(data.itemRequests[0].responses);
    assert.equal((await as("student-2", "POST", `/conversations/${chat.id}/messages`, { text: "Thanks", reference })).status, 201);
    assert.deepEqual(data.itemRequests[0].responses, before);
  });

  it("validates direct-chat/reference seed fixtures without changing existing IDs", () => {
    const fixtures = demoFixtures();
    fixtures.conversations.push({ id: 2, listingId: null, participantIds: ["owner-1", "student-2"], messages: [{
      id: 2, type: "text", senderId: "owner-1", text: "I have a charger", reference: quick, sentAt: "2026-11-04T10:00:00Z",
    }] });
    assert.deepEqual(prepareFixtures(fixtures).messages.at(-1).reference, quick);
    fixtures.conversations.at(-1).messages[0].reference.id = 999;
    assert.throws(() => prepareFixtures(fixtures), /Invalid demo fixtures/);
  });
});
