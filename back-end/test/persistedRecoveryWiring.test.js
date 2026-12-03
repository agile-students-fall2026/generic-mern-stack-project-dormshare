import assert from "node:assert/strict";
import { describe, it } from "mocha";
import { createTestApp } from "./helpers/app.js";
import { startTestServer } from "./helpers/server.js";

describe("Persisted recovery selection (#204)", () => {
  it("fails recovery closed rather than using process Maps when database models are missing", async () => {
    const app = createTestApp({ database: { connection: { readyState: 1 }, models: { User: {} } },
      accounts: { persistent: true }, recovery: { secret: "Synthetic stable recovery wiring secret", deliver: async () => {} } });
    const server = await startTestServer(app);
    try {
      const response = await fetch(`${server.baseUrl}/api/auth/forgot-password`, { method: "POST",
        headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "student@nyu.edu" }) });
      assert.equal(response.status, 503);
      assert.equal((await response.json()).error, "Password recovery is temporarily unavailable. Try again later.");
      assert.equal((await fetch(`${server.baseUrl}/api/health`)).status, 200);
    } finally { await app.locals.recovery.idle(); await server.close(); }
  });
});
