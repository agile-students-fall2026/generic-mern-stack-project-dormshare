import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "mocha";
import { createTestApp, fixtureToken } from "./helpers/app.js";
import { mockData } from "./fixtures.js";
import { startTestServer } from "./helpers/server.js";

describe("Public portfolio marketplace access", () => {
  let data;
  let app;
  let server;
  beforeEach(async () => {
    data = mockData();
    data.listings.push({ ...data.listings[0], id: 2, title: "Private draft", status: "draft" });
    data.users.push({ id: "visitor-3", name: "Another visitor" });
    app = createTestApp({ store: { load: async () => data } });
    server = await startTestServer(app);
  });
  afterEach(async () => { await server?.close(); });

  async function api(method, path, body, token) {
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  it("lets guests list, search, filter and open published items without exposing private records", async () => {
    for (const path of ["/listings", "/listings?search=LaMp", "/listings?category=Study%20supplies",
      "/listings?search=lamp&category=Study%20supplies"]) {
      const result = await api("GET", path);
      assert.equal(result.status, 200, path);
      assert.deepEqual(result.body.map(({ id }) => id), [1], path);
    }
    const empty = await api("GET", "/listings?search=missing");
    assert.deepEqual(empty, { status: 200, body: [] });
    assert.equal((await api("GET", "/listings?category=unknown")).status, 400);
    assert.equal((await api("GET", "/listings?search=lamp&search=desk")).status, 400);
    assert.equal((await api("GET", "/listings/1")).body.title, "Desk lamp");
    assert.equal((await api("GET", "/listings/1/availability")).status, 200);
    for (const path of ["/listings/2", "/listings/2/availability", "/listings/999"]) {
      assert.equal((await api("GET", path)).status, 404, path);
    }
    const bootstrap = await api("GET", "/mock-data");
    assert.equal(bootstrap.status, 200);
    assert.deepEqual(bootstrap.body.listings.map(({ id }) => id), [1]);
    for (const field of ["rentals", "conversations", "itemRequests", "reviews"]) {
      assert.deepEqual(bootstrap.body[field], [], field);
    }
    assert.deepEqual(bootstrap.body.users.map(({ id }) => id), ["owner-1"]);
  });

  it("requires a server session for every user action and private collection", async () => {
    const before = structuredClone(data);
    const routes = [
      ["POST", "/listings"], ["PUT", "/listings/1"], ["PATCH", "/listings/1/status"],
      ["PUT", "/listings/1/photo"], ["DELETE", "/listings/1/photo"], ["PUT", "/listings/1/availability"],
      ["POST", "/bookings"], ["PATCH", "/bookings/101/status"], ["POST", "/bookings/101/extensions"],
      ["PATCH", "/bookings/101/extensions"], ["POST", "/bookings/101/cancel"],
      ["POST", "/handoff/101/pickup"], ["POST", "/handoff/101/return"],
      ["POST", "/conversations"], ["POST", "/conversations/1/messages"], ["POST", "/conversations/1/reference"],
      ["POST", "/conversations/1/offers"], ["POST", "/conversations/1/offers/1/accept"],
      ["POST", "/conversations/1/offers/1/decline"], ["POST", "/item-requests"],
      ["POST", "/item-requests/1/responses"], ["PATCH", "/item-requests/1/close"],
      ["POST", "/quick-borrow"], ["POST", "/reports"], ["POST", "/reviews"],
      ["POST", "/saved-items"], ["DELETE", "/saved-items"], ["PUT", "/users/me"],
      ["PATCH", "/notifications/message-1-1"], ["POST", "/notifications/read-all"],
      ...["/users/me", "/listings/mine", "/bookings/101", "/bookings/requests", "/bookings/extension-requests",
        "/bookings/101/review", "/handoff/101", "/owner/dashboard", "/conversations", "/conversations/1",
        "/conversations/1/participants", "/item-requests", "/item-requests/1", "/quick-borrow",
        "/requests-board", "/reports/DS-101", "/rentals/mine", "/saved-items", "/notifications"]
        .map((path) => ["GET", path]),
    ];
    for (const [method, path] of routes) {
      const result = await api(method, path, method === "GET" ? undefined : {});
      assert.equal(result.status, 401, `${method} ${path}`);
      assert.equal(result.body.error, "Sign in required.");
    }
    assert.deepEqual(data, before);
  });

  it("keeps ownership and participant checks after signing in", async () => {
    const token = await fixtureToken(app, "visitor-3");
    const before = structuredClone(data);
    const routes = [
      ["PUT", "/listings/1", {}], ["PATCH", "/listings/1/status", { status: "paused" }],
      ["PUT", "/listings/1/availability", { unavailableDates: [] }],
      ["DELETE", "/listings/1/photo", {}], ["GET", "/bookings/101"],
      ["PATCH", "/bookings/101/status", { status: "declined" }], ["POST", "/bookings/101/cancel", {}],
      ["GET", "/handoff/101"], ["POST", "/handoff/101/pickup", {}],
      ["GET", "/conversations/1"], ["POST", "/conversations/1/messages", { text: "Unauthorized message" }],
      ["POST", "/conversations/1/offers/1/accept", {}], ["PATCH", "/item-requests/1/close", {}],
      ["POST", "/reviews", { bookingId: 101, communicationRating: 5, itemCareRating: 5, overallRating: 5 }],
    ];
    for (const [method, path, body] of routes) {
      assert.equal((await api(method, path, body, token)).status, 403, `${method} ${path}`);
    }
    assert.deepEqual(data, before);
  });
});
