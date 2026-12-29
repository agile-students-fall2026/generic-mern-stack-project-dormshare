import assert from "node:assert/strict";
import { describe, it } from "mocha";
import { createTestApp } from "./helpers/app.js";
import { memoryVerificationRepository } from "./helpers/verificationRepository.js";
import { createVerification } from "../services/verification.js";
import { startTestServer } from "./helpers/server.js";

async function withRoutes(test, { failDelivery = false, configured = true, deliver } = {}) {
  const repository = memoryVerificationRepository();
  const messages = [];
  let time = 1000000;
  let sequence = 0;
  let creates = 0;
  const accounts = { persistent: true, async create(user) {
    creates += 1;
    if (repository.accounts.has(user.email)) throw new Error("This test creates each identity once");
    repository.accounts.set(user.email, structuredClone(user));
    return { user };
  } };
  const verification = createVerification({ repository, secret: configured ? "Synthetic stable verification route secret" : undefined,
    now: () => time, generateCode: () => String(++sequence).padStart(6, "0"), deliver: async (message) => {
      if (failDelivery) throw new Error("private provider response");
      messages.push(message);
      await deliver?.(message);
    } });
  const app = createTestApp({ accounts, verification });
  const server = await startTestServer(app);
  const post = async (path, body) => {
    const response = await fetch(`${server.baseUrl}/api/auth/${path}`, { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json(), retry: response.headers.get("retry-after") };
  };
  try { await test({ post, messages, repository, verification, advance: (duration) => { time += duration; }, creates: () => creates }); }
  finally { await verification.idle(); await server.close(); }
}
const details = { fullName: "Synthetic student", email: "student+portfolio@example.com", password: "Synthetic secure password" };

describe("Signup email and resend API (#239)", () => {
  it("keeps HTTP public capacity equal for eligible, unknown and verified email", () => withRoutes(async ({ post, repository, messages }) => {
    const classes = ["eligible", "unknown", "verified"];
    for (const kind of ["eligible", "verified"]) repository.accounts.set(`${kind}@nyu.edu`, {
      id: `account-${kind}`, kind: "registered", email: `${kind}@nyu.edu`,
      displayName: "Student", campusArea: "", emailVerified: kind === "verified",
    });
    const jobs = Array.from({ length: 20 }, (_, index) => ({ id: `lease-${index}`, expiresAt: Date.now() + 45000 }));
    repository.control.jobs.push(...jobs);
    const admitted = [];
    for (const kind of classes) admitted.push(await post("resend-verification", { email: `${kind}@nyu.edu` }));
    assert.equal(admitted[0].status, 202);
    assert.deepEqual(admitted[1], admitted[0]);
    assert.deepEqual(admitted[2], admitted[0]);
    assert.equal(messages.length, 0);
    assert.deepEqual(repository.control.jobs, jobs);
    assert.equal(repository.control.admissions.length, 3);
    for (const kind of ["eligible", "verified"]) repository.accounts.set(`new-${kind}@nyu.edu`, {
      id: `account-new-${kind}`, kind: "registered", email: `new-${kind}@nyu.edu`,
      displayName: "Student", campusArea: "", emailVerified: kind === "verified",
    });
    repository.control.admissions = Array(20).fill(1025000);
    const denied = [];
    for (const kind of classes) denied.push(await post("resend-verification", { email: `new-${kind}@nyu.edu` }));
    assert.equal(denied[0].status, 503);
    assert.deepEqual(denied[1], denied[0]);
    assert.deepEqual(denied[2], denied[0]);
  }));
  it("returns only a profile and delivery status, sends again through resend, and verifies without a session", () => withRoutes(async ({ post, messages, advance, verification }) => {
    const signup = await post("signup", details);
    assert.equal(signup.status, 201);
    assert.deepEqual(signup.body.verification, { delivery: "sent", retryAfterSeconds: 60 });
    assert.equal(Object.hasOwn(signup.body, "demoCode"), false);
    assert.equal(Object.hasOwn(signup.body, "token"), false);
    assert.equal(JSON.stringify(signup.body).includes(messages[0].code), false);
    const cooldown = await post("resend-verification", { email: details.email });
    assert.equal(cooldown.status, 429);
    assert.equal(cooldown.retry, "60");
    advance(60000);
    const resent = await post("resend-verification", { email: details.email });
    assert.equal(resent.status, 202);
    await verification.idle();
    assert.equal(messages.length, 2);
    assert.equal((await post("verify", { email: details.email, code: messages[0].code })).status, 400);
    const verified = await post("verify", { email: details.email, code: messages[1].code });
    assert.equal(verified.status, 200);
    assert.deepEqual(Object.keys(verified.body), ["user"]);
    assert.equal(verified.body.user.emailVerified, true);
    assert.equal((await post("verify", { email: details.email, code: messages[1].code })).status, 400);
  }));

  it("keeps navigation available after account creation when delivery fails and hides resend outcomes", () => withRoutes(async ({ post, advance, creates }) => {
    const signup = await post("signup", details);
    assert.equal(signup.status, 201);
    assert.deepEqual(signup.body.verification, { delivery: "failed", retryAfterSeconds: 60 });
    assert.equal(creates(), 1);
    advance(60000);
    const eligible = await post("resend-verification", { email: details.email });
    const missing = await post("resend-verification", { email: "missing@nyu.edu" });
    assert.equal(eligible.status, 202);
    assert.deepEqual(eligible, missing);
    assert.equal(JSON.stringify(eligible).includes("private provider response"), false);
  }, { failDelivery: true }));

  it("refuses signup before creating an account when delivery configuration is unavailable", () => withRoutes(async ({ post, creates }) => {
    const response = await post("signup", details);
    assert.equal(response.status, 503);
    assert.equal(creates(), 0);
  }, { configured: false }));

  it("returns the same resend response for eligible and unknown email while provider delivery is held", async () => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    let sent = 0;
    await withRoutes(async ({ post, advance, verification }) => {
      await post("signup", details);
      advance(60000);
      const eligible = post("resend-verification", { email: details.email });
      try {
        const missing = await post("resend-verification", { email: "missing@nyu.edu" });
        const observed = await Promise.race([eligible, new Promise((resolve) => setTimeout(() => resolve("waiting-for-provider"), 200))]);
        assert.notEqual(observed, "waiting-for-provider", "Eligible resend must not wait for provider completion");
        assert.deepEqual(observed, missing);
      } finally { release(); await eligible; await verification.idle(); }
    }, { deliver: async () => { if (++sent > 1) await held; } });
  });
});
