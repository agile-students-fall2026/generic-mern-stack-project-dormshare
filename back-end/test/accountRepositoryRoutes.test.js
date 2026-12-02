import assert from "node:assert/strict";
import { describe, it } from "mocha";
import { createApp } from "../app.js";
import { startTestServer } from "./helpers/server.js";

describe("Repository-backed account routes (#201)", () => {
  it("creates accounts without touching the feature store and returns only profile fields", async () => {
    let created;
    let reads = 0;
    const accounts = { persistent: true, create: async (user, credentials) => {
      created = { user, credentials };
      return { user: { ...user, salt: "private-salt", passwordHash: "private-hash" }, credentials };
    } };
    const server = await startTestServer(createApp({ accounts, store: { load: async () => { reads += 1; throw new Error(); } } }));
    try {
      const response = await fetch(`${server.baseUrl}/api/auth/signup`, { method: "POST",
        headers: { "content-type": "application/json" }, body: JSON.stringify({ fullName: " Student ",
          email: " STUDENT@NYU.EDU ", password: "Synthetic test password", authVersion: 99 }) });
      assert.equal(response.status, 201);
      const body = await response.json();
      assert.equal(body.user.email, "student@nyu.edu");
      assert.equal(body.user.displayName, "Student");
      assert.equal(reads, 0);
      assert.equal(Object.hasOwn(body.user, "passwordHash"), false);
      assert.equal(Object.hasOwn(body.user, "salt"), false);
      assert.equal(created.user.authVersion, 0);
      assert.notEqual(created.credentials.hash.toString("hex"), "Synthetic test password");
      assert.match(body.demoCode, /^\d{6}$/);
    } finally { await server.close(); }
  });

  it("rejects a version-bound session after its account changes and never falls back to mock users", async () => {
    const accounts = { persistent: true, findById: async () => ({ user: {
      id: "account-student", kind: "registered", authVersion: 1,
    } }) };
    const app = createApp({ accounts, store: { load: async () => { throw new Error("No mock lookup permitted"); } } });
    const token = "a".repeat(64);
    app.locals.auth.sessions.set(token, { userId: "account-student", authVersion: 0, kind: "registered" });
    const server = await startTestServer(app);
    try {
      const response = await fetch(`${server.baseUrl}/api/users/me`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(response.status, 401);
    } finally { await server.close(); }
  });

  it("serves a valid persisted profile without exposing its private snapshot", async () => {
    const user = { id: "account-student", kind: "registered", authVersion: 0, email: "student@nyu.edu",
      displayName: "Student", campusArea: "Library", emailVerified: true, salt: "private", passwordHash: "private" };
    const accounts = { persistent: true, findById: async () => ({ user }) };
    const app = createApp({ accounts, store: { load: async () => { throw new Error("No mock lookup permitted"); } } });
    const token = "b".repeat(64);
    app.locals.auth.sessions.set(token, { userId: user.id, authVersion: 0, kind: "registered" });
    const server = await startTestServer(app);
    try {
      const response = await fetch(`${server.baseUrl}/api/users/me`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { user: { id: user.id, email: user.email, displayName: user.displayName,
        campusArea: user.campusArea, emailVerified: true } });
    } finally { await server.close(); }
  });
});
