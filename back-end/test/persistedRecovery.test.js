import assert from "node:assert/strict";
import { describe, it } from "mocha";

const minute = 60000;
const secret = "Synthetic stable recovery test secret 204";
const email = "recover+portfolio@example.com";
const confirmation = { message: "If an account exists for this email, password reset instructions will be sent." };
const reject = (promise, status) => assert.rejects(promise, (error) => error.status === status);

// A transaction-shaped test adapter. MongoDB concurrency and rollback are tested
// separately against owned Atlas collections, rather than emulated here.
function memoryRepository(accounts) {
  let data = { control: { admissions: [], jobs: [] }, limits: new Map(), states: new Map() };
  let tail = Promise.resolve();
  return {
    get data() { return data },
    transact(work) {
      const result = tail.then(async () => {
        const next = structuredClone(data);
        const key = (scope, digest) => `${scope}:${digest}`;
        const value = await work({
          control: next.control,
          getLimit: async (scope, digest) => next.limits.get(key(scope, digest)) ?? null,
          putLimit: async (entry) => { next.limits.set(key(entry.scope, entry.keyDigest), structuredClone(entry)); },
          countLimits: async (scope, time) => [...next.limits.values()].filter((entry) => entry.scope === scope && entry.expiresAt.getTime() > time).length,
          getState: async (id) => next.states.get(id) ?? null,
          getGrant: async (digest) => [...next.states.values()].find((entry) => entry.active?.kind === "grant" && entry.active.digest === digest) ?? null,
          putState: async (entry) => { next.states.set(entry.userId, structuredClone(entry)); },
          deleteState: async (id) => { next.states.delete(id); },
          guardCredentials: async (snapshot) => accounts.isCurrent(snapshot),
          changePassword: async (...args) => accounts.changePassword(...args),
        });
        data = next;
        return value;
      });
      tail = result.catch(() => {});
      return result;
    },
  };
}

async function setup(options = {}) {
  const module = await import("../services/persistedRecovery.js").catch(() => ({}));
  assert.equal(typeof module.createPersistedRecovery, "function", "Persisted recovery must exist");
  let time = Date.UTC(2026, 11, 2);
  let nextCode = 1;
  const user = { id: "account-recover", email, kind: "registered", emailVerified: false, authVersion: 0, salt: "a".repeat(32) };
  const snapshot = () => ({ user: { ...user }, identity: { id: user.id, email }, credentials: { version: user.authVersion, salt: user.salt } });
  const accounts = {
    persistent: true,
    async findByEmail(input) { return input === email ? snapshot() : null; },
    async findById(id) { return id === user.id ? snapshot() : null; },
    isCurrent(value) { return value?.identity.id === user.id && value.credentials.version === user.authVersion && value.credentials.salt === user.salt; },
    async changePassword(value, credentials) {
      if (!accounts.isCurrent(value)) return false;
      user.salt = credentials.salt;
      user.authVersion += 1;
      return true;
    },
  };
  const repository = memoryRepository(accounts);
  const messages = [];
  const settings = { accounts, repository, secret, now: () => time,
    generateCode: () => String(nextCode++).padStart(8, "0"),
    deliver: async (message) => { messages.push(message); }, ...options };
  const create = () => module.createPersistedRecovery(settings);
  const service = create();
  return { service, create, settings, repository, messages, user, accounts,
    advance: (duration) => { time += duration },
    ask: (address = email, ip = "192.0.2.1") => service.requestReset({ email: address, ip }),
    verify: (code, target = service, ip = "192.0.2.1") => target.verifyCode({ email, code, ip }),
    reset: (token, target = service, ip = "192.0.2.1") => target.resetPassword({ resetToken: token, password: "Synthetic replacement password", ip }),
    code: () => messages.filter((message) => message.kind === "password-reset").at(-1)?.code,
  };
}

describe("Persisted recovery orchestration (#204)", () => {
  it("uses the same stored code and proof in independent service instances", async () => {
    const h = await setup();
    assert.deepEqual(await h.ask(), confirmation);
    await h.service.idle();
    assert.match(h.code(), /^\d{8}$/);
    const second = h.create();
    const proof = await h.verify(h.code(), second);
    assert.equal(proof.expiresIn, 300);
    assert.match(proof.resetToken, /^[a-f0-9]{64}$/);
    const third = h.create();
    assert.equal((await h.reset(proof.resetToken, third)).message, "Password updated. Sign in with your new password.");
    assert.equal(h.user.authVersion, 1);
    assert.equal(h.user.emailVerified, false);
    await reject(h.reset(proof.resetToken), 400);
    await third.idle();
  });

  it("persists five wrong attempts across instances and different IPs", async () => {
    const h = await setup();
    await h.ask(); await h.service.idle();
    for (let index = 0; index < 5; index += 1) await reject(h.verify("invalid", h.create(), `192.0.2.${index + 10}`), 400);
    await reject(h.verify(h.code(), h.create()), 400);
    assert.equal(h.user.authVersion, 0);
  });

  it("allows one concurrent proof and one concurrent password reset", async () => {
    const h = await setup();
    await h.ask(); await h.service.idle();
    const proofs = await Promise.allSettled([h.verify(h.code()), h.verify(h.code(), h.create())]);
    assert.equal(proofs.filter((entry) => entry.status === "fulfilled").length, 1);
    const token = proofs.find((entry) => entry.status === "fulfilled").value.resetToken;
    const resets = await Promise.allSettled([h.reset(token), h.reset(token, h.create())]);
    assert.equal(resets.filter((entry) => entry.status === "fulfilled").length, 1);
    assert.equal(h.user.authVersion, 1);
    await h.service.idle();
  });

  it("persists request IP and shared malformed verification/reset limits", async () => {
    const h = await setup();
    for (let index = 0; index < 20; index += 1) { await h.ask(`unknown${index}@nyu.edu`); await h.service.idle(); h.advance(25000); }
    await reject(h.create().requestReset({ email, ip: "192.0.2.1" }), 429);
    for (let index = 0; index < 10; index += 1) await reject(h.verify("bad", h.create(), "198.51.100.1"), 400);
    await reject(h.reset("bad", h.create(), "198.51.100.1"), 429);
  });

  it("retains address spacing and five-per-hour suppression after reconstruction", async () => {
    const h = await setup();
    for (let index = 0; index < 5; index += 1) {
      await h.ask(); await h.service.idle();
      assert.deepEqual(await h.create().requestReset({ email, ip: "192.0.2.2" }), confirmation);
      h.advance(minute);
    }
    assert.equal(h.messages.length, 5);
    assert.deepEqual(await h.ask(), confirmation);
    await h.service.idle();
    assert.equal(h.messages.length, 5);
  });

  it("keeps known and unknown public admission reservations after jobs finish", async () => {
    for (const address of [email, "unknown@nyu.edu"]) {
      const h = await setup({ policy: { deliveryCapacity: 1 } });
      await h.ask(address); await h.service.idle();
      h.advance(24999);
      await reject(h.create().requestReset({ email: "another@nyu.edu", ip: "192.0.2.2" }), 503);
      h.advance(1);
      assert.deepEqual(await h.create().requestReset({ email: "another@nyu.edu", ip: "192.0.2.2" }), confirmation);
    }
  });

  it("fails closed at limiter capacity and reuses expired keys", async () => {
    const h = await setup({ policy: { metadataCapacity: 1 } });
    await h.ask("unknown@nyu.edu"); await h.service.idle();
    h.advance(25000);
    await reject(h.ask(email, "192.0.2.2"), 503);
    h.advance(60 * minute);
    assert.deepEqual(await h.ask(email, "192.0.2.2"), confirmation);
    await h.service.idle();
  });

  it("can consume an existing proof while public admissions are full", async () => {
    const h = await setup({ policy: { deliveryCapacity: 1 } });
    await h.ask(); await h.service.idle();
    const proof = await h.verify(h.code());
    h.advance(25000);
    await h.ask("unknown@nyu.edu"); await h.service.idle();
    await h.reset(proof.resetToken, h.create());
    assert.equal(h.user.authVersion, 1);
    await reject(h.ask("another@nyu.edu"), 503);
    await h.service.idle();
  });

  it("bounds private jobs across instances independently of public reservation expiry", async () => {
    const waiting = Promise.withResolvers();
    const started = Promise.withResolvers();
    const h = await setup({ policy: { deliveryCapacity: 1 }, deliver: async () => { started.resolve(); await waiting.promise; } });
    await h.ask(); await started.promise;
    h.advance(25000);
    const next = h.create();
    assert.deepEqual(await next.requestReset({ email: "unknown@nyu.edu", ip: "192.0.2.2" }), confirmation);
    await next.idle();
    assert.equal(h.repository.data.control.jobs.length, 1);
    assert.equal(h.repository.data.control.admissions.length, 1);
    waiting.resolve(); await h.service.idle();
    assert.equal(h.repository.data.control.jobs.length, 0);
  });

  it("does not reclaim a live job when the injected permission clock advances beyond its lease", async () => {
    const h = await setup({ policy: { deliveryCapacity: 1 } });
    const lookup = h.accounts.findByEmail;
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    let live = 0;
    let peak = 0;
    h.accounts.findByEmail = async (...args) => {
      live += 1;
      peak = Math.max(peak, live);
      try { if (args[0] === email) { started.resolve(); await release.promise; } return await lookup(...args); }
      finally { live -= 1; }
    };
    await h.ask(); await started.promise;
    try {
      h.advance(45001);
      const next = h.create();
      await next.requestReset({ email: "unknown@nyu.edu", ip: "192.0.2.2" });
      await next.idle();
      assert.equal(peak, 1);
    } finally { release.resolve(); await h.service.idle(); }
  });

  it("cancels unfinished lookup before its private work reservation can expire", async () => {
    const h = await setup({ policy: { jobTimeoutMs: 25 } });
    const lookup = h.accounts.findByEmail;
    const release = Promise.withResolvers();
    let aborted = false;
    h.accounts.findByEmail = async (input, { signal } = {}) => {
      await new Promise((resolve, reject) => {
        signal?.addEventListener("abort", () => { aborted = true; reject(signal.reason); }, { once: true });
        release.promise.then(resolve);
      });
      return lookup(input);
    };
    const fallback = setTimeout(() => release.resolve(), 150);
    try {
      await h.ask(); await h.service.idle();
      assert.equal(aborted, true);
      assert.equal(h.repository.data.control.jobs.length, 0);
    } finally { clearTimeout(fallback); release.resolve(); }
  });

  it("checks exact code and proof expiry before TTL cleanup", async () => {
    const h = await setup();
    await h.ask(); await h.service.idle();
    h.advance(15 * minute);
    await reject(h.verify(h.code()), 400);
    assert.ok(h.repository.data.states.size, "History remains stored beyond active expiry");
    await h.ask(); await h.service.idle();
    h.advance(15 * minute - 1);
    const proof = await h.verify(h.code());
    h.advance(5 * minute);
    await reject(h.reset(proof.resetToken), 400);
  });

  for (const newerFinishesFirst of [false, true]) {
    it(`fences out-of-order delivery (newer first=${newerFinishesFirst})`, async () => {
      const waits = [];
      const h = await setup({ deliver: (message) => new Promise((resolve) => { waits.push({ message, resolve }); }) });
      await h.ask();
      while (waits.length < 1) await new Promise(setImmediate);
      h.advance(minute);
      await h.ask();
      while (waits.length < 2) await new Promise(setImmediate);
      waits[newerFinishesFirst ? 1 : 0].resolve();
      await new Promise(setImmediate);
      waits[newerFinishesFirst ? 0 : 1].resolve();
      await h.service.idle();
      await reject(h.verify(waits[0].message.code), 400);
      assert.equal((await h.verify(waits[1].message.code)).expiresIn, 300);
    });
  }

  it("keeps the previous active code after latest delivery fails", async () => {
    const h = await setup();
    await h.ask(); await h.service.idle();
    const old = h.code();
    h.advance(minute);
    h.settings.deliver = async () => { throw new Error("Synthetic delivery failure"); };
    const next = h.create();
    await next.requestReset({ email, ip: "192.0.2.1" }); await next.idle();
    assert.equal((await h.verify(old)).expiresIn, 300);
  });

  it("keeps the proof usable after a failed conditional password write", async () => {
    const h = await setup();
    await h.ask(); await h.service.idle();
    const proof = await h.verify(h.code());
    const change = h.accounts.changePassword;
    h.accounts.changePassword = async () => { throw new Error("Synthetic storage failure"); };
    await reject(h.reset(proof.resetToken), 503);
    assert.equal(h.user.authVersion, 0);
    h.accounts.changePassword = change;
    await h.reset(proof.resetToken);
    await h.service.idle();
  });

  it("fences pending delivery at proof and retains code history after state cleanup", async () => {
    const h = await setup();
    await h.ask(); await h.service.idle();
    const firstCode = h.code();
    const waiting = Promise.withResolvers();
    const started = Promise.withResolvers();
    h.settings.deliver = async () => { started.resolve(); await waiting.promise; };
    h.advance(minute);
    const other = h.create();
    await other.requestReset({ email, ip: "192.0.2.2" }); await started.promise;
    const proof = await h.verify(firstCode);
    waiting.resolve(); await other.idle();
    await h.reset(proof.resetToken); await h.service.idle();
    h.repository.data.states.clear();
    h.advance(minute);
    const codes = [firstCode, "99999999"];
    h.settings.generateCode = () => codes.shift();
    h.settings.deliver = async (message) => { h.messages.push(message); };
    const restarted = h.create();
    await restarted.requestReset({ email, ip: "192.0.2.2" }); await restarted.idle();
    assert.equal(h.code() === firstCode, false);
  });

  it("stores no reusable code, token, address or password and requires a stable secret", async () => {
    const h = await setup();
    await h.ask(); await h.service.idle();
    const code = h.code();
    const proof = await h.verify(code);
    const stored = JSON.stringify([...h.repository.data.states.values(), ...h.repository.data.limits.values()]);
    for (const value of [code, proof.resetToken, email, "192.0.2.1", secret]) assert.equal(stored.includes(value), false);
    const disabled = await setup({ secret: undefined });
    await reject(disabled.ask(), 503);
  });
});
