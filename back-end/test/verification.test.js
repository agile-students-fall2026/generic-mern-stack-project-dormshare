import assert from "node:assert/strict";
import { describe, it } from "mocha";
import { memoryVerificationRepository } from "./helpers/verificationRepository.js";

const { createVerification } = await import("../services/verification.js").catch(() => ({}));
const secret = "Synthetic stable signup verification secret";
const email = "student+portfolio@example.com";
const user = () => ({ id: "account-verify", kind: "registered", email, displayName: "Student", campusArea: "", emailVerified: false });
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
function harness(options = {}) {
  assert.equal(typeof createVerification, "function", "Signup verification service must exist");
  let time = 1000000;
  let sequence = 0;
  const messages = [];
  const repository = memoryVerificationRepository([user()]);
  const base = { repository, secret, now: () => time,
    generateCode: () => String(++sequence).padStart(6, "0"),
    deliver: async (message) => { messages.push(message); }, ...options };
  return { repository, messages, service: createVerification(base), rebuild: () => createVerification(base),
    advance: (amount) => { time += amount; }, request: { email, ip: "fixture-ip" } };
}

describe("Persisted signup verification (#239)", () => {
  it("acknowledges resend before delivery completes and tracks that work through idle", async () => {
    const entered = deferred();
    const release = deferred();
    const h = harness({ deliver: async () => { entered.resolve(); await release.promise; } });
    assert.equal(typeof h.service.resend, "function", "Resend must have a provider-independent acknowledgement");
    try {
      assert.deepEqual(await h.service.resend(h.request), { message: "If this email needs verification, a code will be sent.", retryAfterSeconds: 60 });
      await entered.promise;
      assert.equal(h.repository.accounts.get(email).verification.active, undefined);
      let idle = false;
      const waiting = h.service.idle().then(() => { idle = true; });
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(idle, false);
      release.resolve();
      await waiting;
      assert.equal(h.repository.accounts.get(email).verification.active.attempts, 0);
    } finally { release.resolve(); await h.service.idle(); }
  });
  it("sends a leading-zero code without storing it and consumes it once", async () => {
    const h = harness();
    assert.equal(h.service.available(), true);
    assert.deepEqual(await h.service.request(h.request), { delivery: "sent", retryAfterSeconds: 60 });
    assert.equal(h.messages[0].kind, "email-verification");
    assert.equal(h.messages[0].code, "000001");
    assert.equal(JSON.stringify([...h.repository.accounts.values()]).includes("000001"), false);
    const verified = await h.service.verify({ ...h.request, code: h.messages[0].code });
    assert.equal(verified.user.emailVerified, true);
    assert.equal(h.repository.accounts.get(email).verification, undefined);
    await assert.rejects(h.service.verify({ ...h.request, code: h.messages[0].code }), { status: 400 });
  });

  it("persists cooldown, expiry and five wrong attempts across reconstruction", async () => {
    const h = harness();
    await h.service.request(h.request);
    await assert.rejects(h.rebuild().request(h.request), { status: 429, retryAfter: 60 });
    for (let index = 0; index < 5; index += 1) await assert.rejects(h.rebuild().verify({ ...h.request, code: "999999" }), { status: 400 });
    assert.equal(h.repository.accounts.get(email).verification.active.attempts, 5);
    await assert.rejects(h.service.verify({ ...h.request, code: h.messages[0].code }), { status: 400 });
    h.advance(60000);
    await h.rebuild().request(h.request);
    h.advance(900000);
    await assert.rejects(h.rebuild().verify({ ...h.request, code: h.messages[1].code }), { status: 400 });
  });

  it("keeps an earlier code valid if resend delivery fails", async () => {
    let fail = false;
    const messages = [];
    const h = harness({ deliver: async (message) => { if (fail) throw new Error("private provider detail"); messages.push(message); } });
    await h.service.request(h.request);
    h.advance(60000);
    fail = true;
    assert.deepEqual(await h.service.request(h.request), { delivery: "failed", retryAfterSeconds: 60 });
    assert.equal((await h.service.verify({ ...h.request, code: messages[0].code })).user.emailVerified, true);
  });

  it("fences an old delivery after a newer resend completes", async () => {
    const entered = deferred();
    const release = deferred();
    const messages = [];
    const h = harness({ deliver: async (message) => { messages.push(message); if (messages.length === 1) { entered.resolve(); await release.promise; } } });
    const older = h.service.request(h.request);
    await entered.promise;
    h.advance(60000);
    assert.equal((await h.rebuild().request(h.request)).delivery, "sent");
    release.resolve();
    assert.equal((await older).delivery, "failed");
    await assert.rejects(h.service.verify({ ...h.request, code: messages[0].code }), { status: 400 });
    assert.equal((await h.service.verify({ ...h.request, code: messages[1].code })).user.emailVerified, true);
  });

  it("does not revive a code when verification wins over an in-flight resend", async () => {
    const entered = deferred();
    const release = deferred();
    let sent = 0;
    const h = harness({ deliver: async () => { if (++sent === 2) { entered.resolve(); await release.promise; } } });
    await h.service.request(h.request);
    h.advance(60000);
    const pending = h.service.request(h.request);
    await entered.promise;
    await h.service.verify({ ...h.request, code: "000001" });
    release.resolve();
    assert.equal((await pending).delivery, "failed");
    assert.equal(h.repository.accounts.get(email).verification, undefined);
  });

  it("charges malformed verification attempts and prevents repeated old code issuance", async () => {
    const h = harness();
    for (let index = 0; index < 10; index += 1) await assert.rejects(h.service.verify({ email: [], code: null, ip: "bad-ip" }), { status: 400 });
    await assert.rejects(h.rebuild().verify({ email, code: "000001", ip: "bad-ip" }), { status: 429 });
    await h.service.request(h.request);
    h.advance(60000);
    const repeated = createVerification({ repository: h.repository, secret, now: () => 1060000, generateCode: () => "000001", deliver: async () => assert.fail("Repeated code must not be delivered") });
    await assert.rejects(repeated.request(h.request), { status: 503 });
  });

  it("allows one concurrent verification and preserves code validity through a password reset", async () => {
    const h = harness();
    await h.service.request(h.request);
    h.repository.accounts.get(email).authVersion = 4;
    h.repository.accounts.get(email).salt = "changed by password reset";
    const results = await Promise.allSettled([h.service, h.rebuild()].map((service) => service.verify({ ...h.request, code: "000001" })));
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(h.repository.accounts.get(email).authVersion, 4);
  });

  it("does not send for missing or already verified accounts and requires persistent configuration", async () => {
    const h = harness();
    assert.equal((await h.service.request({ email: "missing@nyu.edu", ip: "ip" })).delivery, "not-required");
    h.repository.accounts.get(email).emailVerified = true;
    assert.equal((await h.service.request(h.request)).delivery, "not-required");
    assert.equal(h.messages.length, 0);
    const unavailable = createVerification({ secret, deliver: async () => assert.fail() });
    assert.equal(unavailable.available(), false);
    await assert.rejects(unavailable.request(h.request), { status: 503 });
  });

  it("enforces address and IP hourly limits independently of account eligibility", async () => {
    const h = harness();
    for (let index = 0; index < 5; index += 1) {
      await h.service.request(h.request);
      h.advance(60000);
    }
    await assert.rejects(h.rebuild().request(h.request), { status: 429 });
    for (let index = 0; index < 20; index += 1) {
      await h.service.request({ email: `missing-${index}@nyu.edu`, ip: "shared-ip" });
      h.advance(25000);
    }
    await assert.rejects(h.rebuild().request({ email: "missing-last@nyu.edu", ip: "shared-ip" }), { status: 429 });
    assert.equal(h.messages.length, 5);
  });

  it("bounds shared mail work across independent instances before looking up another address", async () => {
    const release = deferred();
    const h = harness({ deliver: async () => release.promise });
    const pending = [];
    for (let index = 0; index < 20; index += 1) {
      const address = `capacity-${index}@nyu.edu`;
      h.repository.accounts.set(address, { ...user(), id: `account-${index}`, email: address });
      pending.push(h.rebuild().request({ email: address, ip: `ip-${index}` }));
    }
    try {
      while (h.repository.control.jobs.length < 20) await new Promise((done) => setImmediate(done));
      await assert.rejects(h.rebuild().request({ email: "unknown-capacity@nyu.edu", ip: "other-ip" }), { status: 503 });
    } finally { release.resolve(); await Promise.all(pending); }
    assert.equal(h.repository.control.jobs.length, 0);
  });

  it("preserves all existing code state when private leases are full behind a public admission", async () => {
    const h = harness();
    await h.service.request(h.request);
    const previous = structuredClone(h.repository.accounts.get(email).verification);
    h.advance(60000);
    h.repository.control.jobs.push(...Array.from({ length: 20 }, (_, index) => ({ id: `private-${index}`, expiresAt: Date.now() + 45000 })));
    const jobs = structuredClone(h.repository.control.jobs);
    assert.deepEqual(await h.rebuild().resend(h.request), {
      message: "If this email needs verification, a code will be sent.", retryAfterSeconds: 60,
    });
    assert.equal(h.messages.length, 1);
    assert.deepEqual(h.repository.accounts.get(email).verification, previous);
    assert.deepEqual(h.repository.control.jobs, jobs);
    assert.equal(h.repository.control.admissions.length, 1);
  });

  it("aborts provider work at ten seconds and never activates a code after its deadline", async () => {
    const original = globalThis.setTimeout;
    let expire;
    let timer;
    const entered = deferred();
    const release = deferred();
    let signal;
    const h = harness({ deliver: async (_message, options) => { signal = options.signal; entered.resolve(); await release.promise; } });
    globalThis.setTimeout = (callback, delay, ...args) => {
      if (delay !== 10000) return original(callback, delay, ...args);
      expire = callback;
      timer = original(() => {}, 60000);
      timer.unref();
      return timer;
    };
    try {
      const pending = h.service.request(h.request);
      await entered.promise;
      expire();
      assert.equal((await pending).delivery, "failed");
      assert.equal(signal.aborted, true);
      release.resolve();
      await h.service.idle();
      assert.equal(h.repository.accounts.get(email).verification.active, undefined);
      assert.equal(h.repository.control.jobs.length, 0);
    } finally { release.resolve(); clearTimeout(timer); globalThis.setTimeout = original; }
  });
});
