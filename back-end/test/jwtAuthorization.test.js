import assert from "node:assert/strict";
import { describe, it } from "mocha";
import { createTestApp as createApp, fixtureToken } from "./helpers/app.js";
import { startTestServer } from "./helpers/server.js";
import { mockData } from "./fixtures.js";
import { validateMockData } from "../../shared/validateMockData.mjs";
import { DatabaseError } from "../database/connection.js";
import { createTokenService } from "../services/tokens.js";
import { randomBytes } from "node:crypto";

const privateRoutes = [
  ["GET", "/users/me"], ["PUT", "/users/me"], ["GET", "/listings/mine"],
  ["GET", "/LISTINGS/MINE/"], ["POST", "/listings"], ["PUT", "/listings/1"], ["PATCH", "/listings/1/status"],
  ["GET", "/bookings/requests"], ["GET", "/bookings/extension-requests"], ["GET", "/bookings/101"],
  ["POST", "/bookings"], ["PATCH", "/bookings/101/status"], ["POST", "/bookings/101/extensions"],
  ["PATCH", "/bookings/101/extensions"], ["POST", "/bookings/101/cancel"],
  ["GET", "/handoff/101"], ["POST", "/handoff/101/pickup"], ["POST", "/handoff/101/return"],
  ["GET", "/conversations"], ["POST", "/conversations"], ["GET", "/conversations/1"],
  ["POST", "/conversations/1/messages"], ["POST", "/conversations/1/offers"],
  ["POST", "/conversations/1/offers/1/accept"], ["POST", "/conversations/1/offers/1/decline"],
  ["GET", "/item-requests"], ["POST", "/item-requests"], ["GET", "/item-requests/1"],
  ["POST", "/item-requests/1/responses"], ["PATCH", "/item-requests/1/close"],
  ["GET", "/quick-borrow"], ["POST", "/quick-borrow"], ["GET", "/requests-board"],
  ["GET", "/owner/dashboard"], ["GET", "/rentals/mine"], ["GET", "/saved-items"],
  ["POST", "/saved-items"], ["DELETE", "/saved-items"], ["GET", "/notifications"],
  ["PATCH", "/notifications/message-1-1"], ["POST", "/notifications/read-all"],
  ["GET", "/bookings/101/review"], ["POST", "/reviews"], ["POST", "/reports"], ["GET", "/reports/DS-101"],
];

describe("JWT route boundaries (#202)", () => {
  it("rejects expired tokens before reading an account or any feature store", async () => {
    let now = Date.UTC(2026, 11, 1);
    let reads = 0;
    const tokens = createTokenService({ secret: randomBytes(32).toString("hex"), now: () => now });
    const app = createApp({ tokens, store: { load: async () => { reads += 1; return mockData(); } } });
    const token = await fixtureToken(app, "owner-1");
    now += 3 * 24 * 3600 * 1000;
    const server = await startTestServer(app);
    try {
      const response = await fetch(`${server.baseUrl}/api/listings/mine`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(response.status, 401);
      assert.equal(reads, 0);
    } finally { await server.close(); }
  });

  it("returns a safe database error instead of falling back to anonymous identity", async () => {
    const accounts = { persistent: true, findById: async () => { throw new DatabaseError(); } };
    const app = createApp({ accounts });
    const token = await fixtureToken(app, "account-test");
    const server = await startTestServer(app);
    try {
      const response = await fetch(`${server.baseUrl}/api/listings`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), { error: "Database is temporarily unavailable." });
    } finally { await server.close(); }
  });

  it("rejects demo JWTs in production and unverified registered identities", async () => {
    const previous = process.env.NODE_ENV;
    const data = mockData();
    data.users.push({ id: "account-unverified", kind: "registered", emailVerified: false, authVersion: 0 });
    const app = createApp({ store: { load: async () => data } });
    const demo = await fixtureToken(app, "owner-1");
    const unverified = await fixtureToken(app, "account-unverified");
    const server = await startTestServer(app);
    try {
      const request = (token) => fetch(`${server.baseUrl}/api/users/me`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal((await request(unverified)).status, 401);
      process.env.NODE_ENV = "production";
      assert.equal((await request(demo)).status, 401);
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
      await server.close();
    }
  });
  it("rejects all anonymous private routes before loading feature data", async () => {
    let reads = 0;
    const app = createApp({ store: { load: async () => { reads += 1; throw new Error("No data access before authentication"); } } });
    const server = await startTestServer(app);
    try {
      for (const [method, path] of privateRoutes) {
        const response = await fetch(`${server.baseUrl}/api${path}`, { method });
        assert.equal(response.status, 401, `${method} ${path}`);
      }
      assert.equal(reads, 0);
    } finally { await server.close(); }
  });

  it("keeps public browsing available with a valid anonymous bootstrap shape", async () => {
    const data = mockData();
    data.reports = [{ description: "private report" }];
    const server = await startTestServer(createApp({ store: { load: async () => data } }));
    try {
      for (const path of ["/health", "/listings", "/listings/1", "/users/owner-1/reputation", "/community-rules"]) {
        assert.equal((await fetch(`${server.baseUrl}/api${path}`)).status, 200, path);
      }
      const response = await fetch(`${server.baseUrl}/api/mock-data`);
      assert.equal(response.status, 200);
      const body = await response.json();
      validateMockData(body);
      for (const key of ["rentals", "conversations", "reviews", "itemRequests"]) assert.deepEqual(body[key], []);
      assert.equal(Object.hasOwn(body, "quickBorrowRequests"), false, "Quick Borrow loads through the requests board (#213)");
      assert.equal(Object.hasOwn(body, "reports"), false);
    } finally { await server.close(); }
  });

  it("derives ownership from a verified JWT and rejects stale, missing or forged identities", async () => {
    const data = mockData();
    const app = createApp({ store: { load: async () => data } });
    const server = await startTestServer(app);
    const request = (method, path, token, body) => fetch(`${server.baseUrl}/api${path}`, { method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body) });
    try {
      const token = await fixtureToken(app, "student-2");
      assert.equal((await request("PATCH", "/listings/1/status", token, { status: "paused", ownerId: "owner-1" })).status, 403);
      const created = await request("POST", "/listings", token, { title: "Desk fan", category: "Appliances", description: "Fan",
        rentalTerms: "Return clean", price: 1, ownerId: "owner-1" });
      assert.equal(created.status, 201);
      assert.equal((await created.json()).ownerId, "student-2");
      const missing = await fixtureToken(app, "missing");
      assert.equal((await request("GET", "/users/me", missing)).status, 401);
      const parts = token.split(".");
      parts[2] = (parts[2][0] === "a" ? "b" : "a") + parts[2].slice(1);
      assert.equal((await request("GET", "/users/me", parts.join("."))).status, 401);
      data.users.find((user) => user.id === "student-2").authVersion = 1;
      assert.equal((await request("GET", "/users/me", token)).status, 401);
      assert.equal(data.listings.find((item) => item.id === 1).status, "published");
    } finally { await server.close(); }
  });

  it("scopes the signed-in bootstrap and retains valid relationships", async () => {
    const data = mockData();
    data.users.push({ id: "student-3", name: "Other student" }, { id: "student-4", name: "Other owner" });
    data.listings.push({ ...data.listings[0], id: 2, ownerId: "student-4", status: "paused" });
    data.rentals.push({ ...data.rentals[0], id: 102, listingId: 2, ownerId: "student-4", borrowerId: "student-3" });
    data.conversations.push({ ...data.conversations[0], id: 2, listingId: 2, participantIds: ["student-4", "student-3"],
      messages: [{ ...data.conversations[0].messages[0], senderId: "student-4", id: 2 }] });
    data.reviews.push({ ...data.reviews[0], id: 2, bookingId: 102, reviewerId: "student-3", reviewedUserId: "student-4" });
    data.reports = [{ description: "private report" }];
    const app = createApp({ store: { load: async () => data } });
    const server = await startTestServer(app);
    try {
      const token = await fixtureToken(app, "owner-1");
      const body = await (await fetch(`${server.baseUrl}/api/mock-data`, { headers: { authorization: `Bearer ${token}` } })).json();
      validateMockData(body);
      assert.deepEqual(body.rentals.map((item) => item.id), [101]);
      assert.deepEqual(body.conversations.map((item) => item.id), [1]);
      assert.equal(body.listings.some((item) => item.id === 2), false);
      assert.equal(body.reviews.some((item) => item.id === 2), false);
      assert.equal(Object.hasOwn(body, "reports"), false);
    } finally { await server.close(); }
  });
});
