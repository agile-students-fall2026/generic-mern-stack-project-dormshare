import { afterEach, describe, it } from "mocha";
import { expect } from "chai";
import { scryptSync } from "node:crypto";
import { createAuthProtection } from "../services/authProtection.js";
import { createTestApp } from "./helpers/app.js";
import { mockData } from "./fixtures.js";
import { startTestServer } from "./helpers/server.js";

describe("Authentication admission", () => {
  let server;
  afterEach(async () => { await server?.close(); });

  it("limits email attempts across IPs and expires the limit", () => {
    let time = 0;
    const protection = createAuthProtection({ now: () => time });
    for (let attempt = 0; attempt < 10; attempt += 1) {
      protection.attempt("login", { email: "student@example.com", ip: `fixture-${attempt}` });
    }
    expect(() => protection.attempt("login", { email: "student@example.com", ip: "another-fixture" }))
      .to.throw().with.property("retryAfter", 900);
    time = 15 * 60_000;
    expect(() => protection.attempt("login", { email: "student@example.com", ip: "another-fixture" })).not.to.throw();
  });

  it("limits address rotation from one IP and IP rotation globally", () => {
    const protection = createAuthProtection({ now: () => 0 });
    for (let attempt = 0; attempt < 30; attempt += 1) {
      protection.attempt("login", { email: `student${attempt}@example.com`, ip: "one-fixture" });
    }
    expect(() => protection.attempt("login", { email: "next@example.com", ip: "one-fixture" }))
      .to.throw().with.property("status", 429);
    for (let attempt = 31; attempt < 120; attempt += 1) {
      protection.attempt("login", { email: `student${attempt}@example.com`, ip: `fixture-${attempt}` });
    }
    expect(() => protection.attempt("login", { email: "last@example.com", ip: "last-fixture" }))
      .to.throw().with.property("retryAfter", 60);
  });

  it("bounds concurrent password work and keeps existing password hashes compatible", async () => {
    const protection = createAuthProtection();
    const jobs = Array.from({ length: 4 }, () => protection.hash("synthetic-password", "synthetic-salt"));
    const rejected = await protection.hash("synthetic-password", "synthetic-salt").catch((error) => error);
    expect(rejected.status).to.equal(429);
    expect(rejected.retryAfter).to.equal(1);
    const hashes = await Promise.all(jobs);
    expect(hashes[0].equals(scryptSync("synthetic-password", "synthetic-salt", 32))).to.equal(true);
    expect(await protection.hash("synthetic-password", "synthetic-salt")).to.deep.equal(hashes[0]);
  });

  it("rejects login floods before lookup or password work and normalizes the address", async () => {
    const data = mockData();
    const app = createTestApp({ store: { load: async () => data } });
    let lookups = 0;
    let hashes = 0;
    app.locals.accounts.findByEmail = async () => { lookups += 1; return null; };
    app.locals.authProtection.hash = async () => { hashes += 1; return Buffer.alloc(32); };
    server = await startTestServer(app);
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await fetch(`${server.baseUrl}/api/auth/login`, {
        method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `192.0.2.${attempt}` },
        body: JSON.stringify({ email: attempt % 2 ? " STUDENT@example.com " : "student@example.com", password: "synthetic-password" }),
      });
      expect(response.status).to.equal(attempt < 10 ? 401 : 429);
      if (attempt === 10) {
        expect(response.headers.get("retry-after")).to.match(/^\d+$/);
        expect(await response.json()).to.deep.equal({ error: "Too many attempts. Try again later." });
      }
    }
    expect(lookups).to.equal(10);
    expect(hashes).to.equal(10);
  });

  it("limits signup before hashing, account creation or verification delivery", async () => {
    const data = mockData();
    const app = createTestApp({ store: { load: async () => data } });
    let hashes = 0;
    app.locals.authProtection.hash = async () => { hashes += 1; return Buffer.alloc(32); };
    server = await startTestServer(app);
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await fetch(`${server.baseUrl}/api/auth/signup`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ fullName: "Synthetic Student", email: `student${attempt}@example.com`, password: "synthetic-password" }),
      });
      expect(response.status).to.equal(attempt < 10 ? 201 : 429);
    }
    expect(hashes).to.equal(10);
    expect(data.users).to.have.length(12);
    expect(app.locals.verificationMessages).to.have.length(10);
  });
});
