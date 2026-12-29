import assert from "node:assert/strict";
import { afterEach, describe, it } from "mocha";
import { createWriteAdmission } from "../middleware/authenticatedWrites.js";
import { createTestApp, fixtureToken } from "./helpers/app.js";
import { mockData } from "./fixtures.js";
import { startTestServer } from "./helpers/server.js";

const headers = (response) => {
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(response.headers.get("x-powered-by"), null);
};

describe("API response protection and write admission", () => {
  let server;
  afterEach(async () => { await server?.close(); });

  it("keeps success, private data, validation, authentication and 404 responses out of caches", async () => {
    const app = createTestApp({ store: { load: async () => mockData() } });
    const token = await fixtureToken(app, "owner-1");
    server = await startTestServer(app);
    for (const [path, options, status] of [
      ["/health", {}, 200],
      ["/conversations", { headers: { authorization: `Bearer ${token}` } }, 200],
      ["/conversations", {}, 401],
      ["/not-a-route", {}, 404],
      ["/auth/signup", { method: "POST", headers: { "content-type": "application/json" }, body: "{" }, 400],
    ]) {
      const response = await fetch(`${server.baseUrl}/api${path}`, options);
      assert.equal(response.status, status);
      headers(response);
      await response.arrayBuffer();
    }
  });

  it("also protects early database availability failures", async () => {
    const database = { connection: { readyState: 0 }, models: { User: {} } };
    server = await startTestServer(createTestApp({ database }));
    const response = await fetch(`${server.baseUrl}/api/health`);
    assert.equal(response.status, 503);
    headers(response);
    await response.arrayBuffer();
  });

  it("shares a user's write budget across message, report and listing handlers before any write", async () => {
    let time = 0;
    const writeAdmission = createWriteAdmission({ now: () => time });
    const data = mockData();
    const app = createTestApp({ store: { load: async () => data }, writeAdmission });
    const token = await fixtureToken(app, "owner-1");
    server = await startTestServer(app);
    for (let attempt = 0; attempt < 119; attempt += 1) writeAdmission({ userId: "owner-1", ip: "fixture" });
    const post = (path, body) => fetch(`${server.baseUrl}/api${path}`, {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-forwarded-for": "192.0.2.1" },
      body: JSON.stringify(body),
    });
    const message = { text: "Synthetic message" };
    const report = { reason: "Other", description: "Synthetic report", listingId: 1 };
    const listing = { title: "Lamp", category: "Appliances", description: "Synthetic listing", price: 1, rentalTerms: "Return clean." };
    const last = await post("/conversations/1/messages", message);
    assert.equal(last.status, 201);
    await last.arrayBuffer();
    for (const [path, body] of [["/conversations/1/messages", message], ["/reports", report], ["/listings", listing]]) {
      const response = await post(path, body);
      assert.equal(response.status, 429);
      assert.equal(response.headers.get("retry-after"), "60");
      headers(response);
      await response.arrayBuffer();
    }
    assert.equal(data.conversations[0].messages.length, 2);
    assert.equal(data.listings.length, 1);
    assert.equal((data.reports ?? []).length, 0);
    const read = await fetch(`${server.baseUrl}/api/listings/mine`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(read.status, 200);
    await read.arrayBuffer();
    const anonymous = await fetch(`${server.baseUrl}/api/reports`, { method: "POST" });
    assert.equal(anonymous.status, 401);
    await anonymous.arrayBuffer();
    time = 60_000;
    const next = await post("/reports", report);
    assert.equal(next.status, 201);
    await next.arrayBuffer();
    assert.equal(data.reports.length, 1);
  });
});
