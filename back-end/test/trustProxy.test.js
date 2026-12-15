import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import express from "express";
import { describe, it } from "mocha";
import { createRecoveryRouter } from "../routes/passwordRecovery.js";
import { startServer } from "../startServer.js";
import { mockData } from "./fixtures.js";
import { createTestApp } from "./helpers/app.js";
import { startTestServer } from "./helpers/server.js";

// Behind host Nginx (#262), proxy_add_x_forwarded_for appends the real client last.
// The first entry is whatever the client chose to send, so it must never be trusted.
const FORWARDED = "198.51.100.7, 203.0.113.9";
const REAL_CLIENT = "203.0.113.9";
const post = (server, path, body) => fetch(`${server.baseUrl}${path}`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-forwarded-for": FORWARDED },
  body: JSON.stringify(body),
});

async function recoveryIp(trustProxy) {
  let seen;
  const app = express();
  if (trustProxy) app.set("trust proxy", trustProxy);
  app.use(express.json());
  app.use("/api/auth", createRecoveryRouter({
    requestReset: async (input) => { seen = input.ip; return {}; },
    verifyCode: async () => ({}),
    resetPassword: async () => ({}),
  }));
  const server = await startTestServer(app);
  try { await post(server, "/api/auth/forgot-password", { email: "student@nyu.edu" }); }
  finally { await server.close(); }
  return seen;
}

async function resendIp(trustProxy) {
  let seen;
  const verification = {
    available: () => true,
    request: async () => ({ delivery: "not-required", retryAfterSeconds: 60 }),
    resend: async (input) => { seen = input.ip; return { message: "ok", retryAfterSeconds: 60 }; },
    verify: async () => ({}),
    idle: async () => {},
  };
  const app = createTestApp({ store: { load: async () => mockData() }, verification, trustProxy });
  const server = await startTestServer(app);
  try { await post(server, "/api/auth/resend-verification", { email: "student@nyu.edu" }); }
  finally { await server.close(); }
  return seen;
}

describe("Client address behind the Nginx reverse proxy (#262)", () => {
  it("uses the socket address, ignoring X-Forwarded-For, when no proxy is trusted", async () => {
    assert.match(await recoveryIp(false), /127\.0\.0\.1$/);
    assert.match(await resendIp(false), /127\.0\.0\.1$/);
  });

  it("uses the address Nginx appended, not a client-supplied entry, when one proxy is trusted", async () => {
    assert.equal(await recoveryIp(1), REAL_CLIENT);
    assert.equal(await resendIp(1), REAL_CLIENT);
  });

  function options(env, seen) {
    const connection = { readyState: 1, close: async () => {} };
    return {
      env: { PORT: "0", JWT_SECRET: randomBytes(32).toString("hex"), ...env },
      connect: async () => { seen.connected = true; return connection; },
      databaseFactory: async () => ({ connection, models: {}, allocateId() {} }),
      appFactory: (appOptions) => { seen.appOptions = appOptions; return express(); },
    };
  }

  it("passes TRUST_PROXY to the app: off when empty, a hop count when set", async () => {
    for (const [value, expected] of [[undefined, false], ["", false], ["1", 1]]) {
      const seen = {};
      const runtime = await startServer(options(value === undefined ? {} : { TRUST_PROXY: value }, seen));
      assert.equal(seen.appOptions.trustProxy, expected);
      await runtime.close();
    }
  });

  it("rejects an unsafe TRUST_PROXY before connecting to the database", async () => {
    for (const value of ["true", "0", "10", "-1", "1.5", "abc", "1,2"]) {
      const seen = {};
      await assert.rejects(startServer(options({ TRUST_PROXY: value }, seen)), /TRUST_PROXY/);
      assert.equal(seen.connected, undefined);
    }
  });
});
