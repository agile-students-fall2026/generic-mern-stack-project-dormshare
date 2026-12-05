import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { after, before, beforeEach, describe, it } from "mocha";
import { createApp } from "../app.js";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { userSchema } from "../models/user.js";
import { recoveryStateSchema, recoveryLimitSchema } from "../models/recovery.js";
import { verificationLimitSchema } from "../models/verificationLimit.js";
import { createTokenService } from "../services/tokens.js";
import { mockData } from "../test/fixtures.js";
import { startTestServer } from "../test/helpers/server.js";

const minute = 60_000;
const hour = 60 * minute;
const stateFields = "+active +recentCodes +addressDigest +requestRevision";
const limitFields = "+keyDigest +times +recentCodes +requestRevision +admissions +jobs";

function latch() {
  let resolve;
  const promise = new Promise((complete) => { resolve = complete; });
  return { promise, resolve };
}

describe("Atlas recovery persistence (#204, explicit opt-in)", function () {
  this.timeout(60000);
  const prefix = `test204_${randomUUID().replaceAll("-", "")}`;
  const collections = { users: `${prefix}_users`, states: `${prefix}_states`, limits: `${prefix}_limits`, verificationLimits: `${prefix}_verification_limits` };
  const secret = randomBytes(32).toString("hex");
  const jwtSecret = randomBytes(32).toString("hex");
  const password = "Synthetic recovery password 204";
  const replacement = "Synthetic replacement password 204";
  const initialTime = Date.now();
  const messages = [];
  const created = [];
  const instances = [];
  let now = initialTime;
  let uri;
  let connection;
  let User;
  let RecoveryState;
  let RecoveryLimit;
  let VerificationLimit;

  function bind() {
    User = connection.model("RecoveryUser204", userSchema, collections.users);
    RecoveryState = connection.model("RecoveryState204", recoveryStateSchema, collections.states);
    RecoveryLimit = connection.model("RecoveryLimit204", recoveryLimitSchema, collections.limits);
    VerificationLimit = connection.model("VerificationLimit204", verificationLimitSchema, collections.verificationLimits);
  }

  async function instance({ deliver = async (message) => { messages.push(message); }, policy } = {}) {
    const app = createApp({ database: { connection, models: { User, RecoveryState, RecoveryLimit, VerificationLimit } },
      tokens: createTokenService({ secret: jwtSecret, now: () => now }),
      store: { load: async () => mockData() },
      recovery: { secret, now: () => now, deliver, policy } });
    const entry = { app, recovery: app.locals.recovery, server: await startTestServer(app) };
    instances.push(entry);
    return entry;
  }

  async function closeInstances() {
    for (const entry of instances) await entry.recovery.idle();
    for (const entry of instances) await entry.server.close();
    instances.length = 0;
  }

  async function reconstruct(options) {
    await closeInstances();
    return instance(options);
  }

  before(async () => {
    uri = process.env.TEST_MONGODB_URI;
    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri))) {
      throw new Error("Set TEST_MONGODB_URI to a dedicated Atlas database named dormshare_test or dormshare_test_<suffix>.");
    }
    connection = await connectDatabase({ uri });
    for (const name of Object.values(collections)) {
      await connection.createCollection(name);
      created.push(name);
    }
    bind();
    await Promise.all([User.init(), RecoveryState.init(), RecoveryLimit.init(), VerificationLimit.init()]);
  });

  beforeEach(async () => {
    await closeInstances();
    await Promise.all([User.deleteMany({}), RecoveryState.deleteMany({}), RecoveryLimit.deleteMany({}), VerificationLimit.deleteMany({})]);
    now = initialTime;
    messages.length = 0;
    await instance();
    await instance();
  });

  after(async () => {
    try { await closeInstances(); } finally {
      try {
        if (connection) for (const name of created) await connection.collection(name).drop().catch((error) => {
          if (error.code !== 26) throw new Error("Could not remove an isolated recovery test collection.");
        });
      } finally { await connection?.close(); }
    }
  });

  async function request(path, body, target = instances[0], token) {
    const response = await fetch(`${target.server.baseUrl}/api${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  async function account(email, verified = true) {
    const signup = await request("/auth/signup", { fullName: "Synthetic recovery student", email, password });
    assert.equal(signup.status, 201);
    if (verified) assert.equal((await request("/auth/verify", { email, code: messages.filter((message) => message.kind === "email-verification" && message.to === email).at(-1).code })).status, 200);
    return signup.body;
  }

  const resets = (email) => messages.filter((message) => message.kind === "password-reset" && message.to === email);

  async function issue(email, target = instances[0], ip = "request-204") {
    await target.recovery.requestReset({ email, ip });
    await target.recovery.idle();
    const delivered = resets(email).at(-1);
    assert.ok(delivered && /^[0-9]{8}$/.test(delivered.code), "Synthetic delivery must capture an eight digit code.");
    return delivered.code;
  }

  const verify = (email, code, target = instances[0], ip = "verify-204") =>
    target.recovery.verifyCode({ email, code, ip });
  const reset = (resetToken, target = instances[0], ip = "reset-204") =>
    target.recovery.resetPassword({ resetToken, password: replacement, ip });
  const rejectsStatus = (work, status) => assert.rejects(work, (error) => error.status === status);

  function freshProcess(payload) {
    return new Promise((resolve, reject) => {
      const child = fork(fileURLToPath(new URL("../test/helpers/recoveryProcess.js", import.meta.url)), [], {
        env: { NODE_ENV: "test", TEST_MONGODB_URI: uri, RECOVERY_TEST_USERS: collections.users,
          RECOVERY_TEST_STATES: collections.states, RECOVERY_TEST_LIMITS: collections.limits,
          RECOVERY_SECRET: secret, JWT_SECRET: jwtSecret },
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
      const deadline = setTimeout(() => { child.kill(); reject(new Error("Isolated recovery process timed out.")); }, 30000);
      let result;
      child.once("message", (message) => { result = message; });
      child.once("error", () => { clearTimeout(deadline); reject(new Error("Could not start the isolated recovery process.")); });
      child.once("exit", (code) => {
        clearTimeout(deadline);
        if (code === 0 && result) resolve(result);
        else reject(new Error("Isolated recovery process ended without a result."));
      });
      child.send({ ...payload, password: replacement, now });
    });
  }

  it("retains codes through a second app and a reconnected database", async () => {
    const email = "reconnect204@nyu.edu";
    await account(email);
    const code = await issue(email);
    assert.equal((await RecoveryState.findOne({}).select(stateFields).lean()).active.kind, "code");
    await closeInstances();
    await connection.close();
    connection = await connectDatabase({ uri });
    bind();
    const reconnected = await instance();
    const second = await instance();
    const proof = await verify(email, code, second);
    await reset(proof.resetToken, reconnected);
    assert.equal((await request("/auth/login", { email, password: replacement })).status, 200);
    await rejectsStatus(() => verify(email, code, second), 400);
  });

  it("accepts a persisted code in a fresh backend process", async () => {
    const email = "codeprocess204@nyu.edu";
    await account(email);
    const code = await issue(email);
    assert.deepEqual(await freshProcess({ mode: "code", email, code }), { ok: true, authVersion: 1 });
    assert.equal((await request("/auth/login", { email, password: replacement }, instances[1])).status, 200);
  });

  it("accepts a persisted proof in a fresh process and revokes old JWTs across apps", async () => {
    const email = "proofprocess204@nyu.edu";
    await account(email);
    await account("unaffected204@nyu.edu");
    const old = await request("/auth/login", { email, password });
    const other = await request("/auth/login", { email: "unaffected204@nyu.edu", password });
    const code = await issue(email);
    const proof = await verify(email, code, instances[1]);
    assert.deepEqual(await freshProcess({ mode: "proof", email, resetToken: proof.resetToken }), { ok: true, authVersion: 1 });
    for (const target of instances) {
      assert.equal((await request("/users/me", undefined, target, old.body.token)).status, 401);
      assert.equal((await request("/users/me", undefined, target, other.body.token)).status, 200);
    }
    await rejectsStatus(() => reset(proof.resetToken), 400);
  });

  it("invalidates a code after five wrong attempts across instances and reconstruction", async () => {
    const email = "attempts204@nyu.edu";
    await account(email);
    const code = await issue(email);
    const wrong = code === "00000000" ? "00000001" : "00000000";
    for (let index = 0; index < 2; index += 1) {
      await rejectsStatus(() => verify(email, wrong, instances[index], `wrong-${index}`), 400);
    }
    const rebuilt = await reconstruct();
    for (let index = 2; index < 5; index += 1) {
      await rejectsStatus(() => verify(email, wrong, rebuilt, `wrong-${index}`), 400);
    }
    await rejectsStatus(() => verify(email, code, rebuilt, "correct-after-five"), 400);
  });

  it("persists the twenty request IP attempts and releases the rolling hour", async () => {
    for (let index = 0; index < 20; index += 1) {
      await instances[index % 2].recovery.requestReset({ email: `unknown${index}@nyu.edu`, ip: "shared-request-ip" });
    }
    const rebuilt = await reconstruct();
    await rejectsStatus(() => rebuilt.recovery.requestReset({ email: "another@nyu.edu", ip: "shared-request-ip" }), 429);
    now += hour;
    await rebuilt.recovery.requestReset({ email: "another@nyu.edu", ip: "shared-request-ip" });
  });

  it("persists address spacing and the five requests per hour after reconstruction", async () => {
    const email = "addresslimit204@nyu.edu";
    await account(email);
    await issue(email);
    const rebuilt = await reconstruct();
    await rebuilt.recovery.requestReset({ email, ip: "spacing-ip" });
    await rebuilt.recovery.idle();
    assert.equal(resets(email).length, 1);
    for (let index = 1; index < 5; index += 1) {
      now += minute;
      await issue(email, rebuilt, `address-${index}`);
    }
    now += minute;
    await rebuilt.recovery.requestReset({ email, ip: "sixth-ip" });
    await rebuilt.recovery.idle();
    assert.equal(resets(email).length, 5);
  });

  it("shares ten malformed verification and reset attempts per IP across reconstruction", async () => {
    for (let index = 0; index < 10; index += 1) {
      const target = index === 5 ? await reconstruct() : instances[0];
      const attempt = index % 2 ? () => target.recovery.resetPassword({ resetToken: "malformed", password, ip: "shared-verify-ip" })
        : () => verify("invalid", "bad", target, "shared-verify-ip");
      await rejectsStatus(attempt, 400);
    }
    await rejectsStatus(() => verify("invalid", "bad", instances[0], "shared-verify-ip"), 429);
    now += 15 * minute;
    await rejectsStatus(() => verify("invalid", "bad", instances[0], "shared-verify-ip"), 400);
  });

  it("retains finished public reservations while proofs remain usable at capacity", async () => {
    const email = "admission204@nyu.edu";
    await account(email);
    const first = await reconstruct({ policy: { deliveryCapacity: 2 } });
    const code = await issue(email, first);
    await first.recovery.requestReset({ email: "unknownadmission@nyu.edu", ip: "unknown-admission" });
    await first.recovery.idle();
    const rebuilt = await reconstruct({ policy: { deliveryCapacity: 2 } });
    await rejectsStatus(() => rebuilt.recovery.requestReset({ email: "full@nyu.edu", ip: "full-admission" }), 503);
    const proof = await verify(email, code, rebuilt);
    await reset(proof.resetToken, rebuilt);
    await rebuilt.recovery.idle();
    assert.equal(messages.filter((message) => message.kind === "password-changed").length, 0);
    now += 25_000;
    await rebuilt.recovery.requestReset({ email: "released@nyu.edu", ip: "released-admission" });
  });

  it("fails closed at persisted metadata capacity and frees expired keys", async () => {
    const first = await reconstruct({ policy: { metadataCapacity: 1 } });
    await first.recovery.requestReset({ email: "capacityone@nyu.edu", ip: "capacity-one" });
    await first.recovery.idle();
    const rebuilt = await reconstruct({ policy: { metadataCapacity: 1 } });
    await rejectsStatus(() => rebuilt.recovery.requestReset({ email: "capacitytwo@nyu.edu", ip: "capacity-two" }), 503);
    now += hour;
    await rebuilt.recovery.requestReset({ email: "capacitytwo@nyu.edu", ip: "capacity-two" });
  });

  it("checks code and proof expiry before asynchronous TTL deletion", async () => {
    const email = "expiry204@nyu.edu";
    await account(email);
    const code = await issue(email);
    now += 15 * minute;
    assert.ok(await RecoveryState.findOne({}).select(stateFields).lean());
    await rejectsStatus(() => verify(email, code, instances[1]), 400);
    const next = await issue(email, instances[1], "later-request");
    const proof = await verify(email, next, instances[1], "later-verify");
    now += 5 * minute;
    assert.ok(await RecoveryState.findOne({ "active.kind": "grant" }).select(stateFields).lean());
    await rejectsStatus(() => reset(proof.resetToken, instances[0], "expired-proof"), 400);
    assert.equal((await User.findOne({ email }).lean()).authVersion, 0);
  });

  it("allows exactly one concurrent verification and one concurrent password reset", async () => {
    const email = "concurrent204@nyu.edu";
    await account(email);
    const code = await issue(email);
    const checked = await Promise.allSettled(instances.map((target, index) => verify(email, code, target, `concurrent-verify-${index}`)));
    assert.equal(checked.filter((item) => item.status === "fulfilled").length, 1);
    assert.equal(checked.find((item) => item.status === "rejected").reason.status, 400);
    const proof = checked.find((item) => item.status === "fulfilled").value.resetToken;
    const changed = await Promise.allSettled(instances.map((target, index) => reset(proof, target, `concurrent-reset-${index}`)));
    assert.equal(changed.filter((item) => item.status === "fulfilled").length, 1);
    assert.equal(changed.find((item) => item.status === "rejected").reason.status, 400);
    assert.equal((await User.findOne({ email }).lean()).authVersion, 1);
  });

  it("cancels native account reads when private work is aborted", async () => {
    const email = "cancel204@nyu.edu";
    await account(email);
    const controller = new AbortController();
    controller.abort(new Error("Synthetic private work cancellation"));
    await assert.rejects(instances[0].app.locals.accounts.findByEmail(email, { signal: controller.signal }),
      (error) => error === controller.signal.reason);
  });

  it("rolls back credentials and proof consumption after an actual transactional password write fails", async () => {
    const email = "rollback204@nyu.edu";
    await account(email);
    const code = await issue(email);
    const proof = await verify(email, code);
    const accounts = instances[0].app.locals.accounts;
    const changePassword = accounts.changePassword;
    let writes = 0;
    accounts.changePassword = async (...args) => {
      assert.ok(args[2]?.session, "Recovery must supply the transaction session to the password write.");
      assert.equal(await changePassword(...args), true);
      writes += 1;
      throw new Error("Synthetic failure after transactional password write.");
    };
    try {
      await assert.rejects(() => reset(proof.resetToken), (error) =>
        error.status === 503 && error.message === "Password recovery is temporarily unavailable. Try again later.");
    }
    finally { accounts.changePassword = changePassword; }
    assert.equal(writes, 1);
    assert.equal((await User.findOne({ email }).lean()).authVersion, 0);
    assert.equal((await request("/auth/login", { email, password })).status, 200);
    assert.equal((await RecoveryState.findOne({}).select(stateFields).lean()).active.kind, "grant");
    await reset(proof.resetToken, instances[1]);
    assert.equal((await request("/auth/login", { email, password: replacement })).status, 200);
  });

  it("keeps the newest successfully delivered code when an older delivery finishes last", async () => {
    const email = "ordering204@nyu.edu";
    await account(email);
    const started = latch();
    const release = latch();
    let firstCode;
    const first = await instance({ deliver: async (message) => {
      messages.push(message);
      firstCode = message.code;
      started.resolve();
      await release.promise;
    } });
    await first.recovery.requestReset({ email, ip: "older-delivery" });
    await started.promise;
    try {
      now += minute;
      const latest = await issue(email, instances[1], "newer-delivery");
      release.resolve();
      await first.recovery.idle();
      await rejectsStatus(() => verify(email, firstCode, first), 400);
      await verify(email, latest, instances[1]);
    } finally { release.resolve(); }
  });

  it("keeps the previous active code if the latest delivery fails", async () => {
    const email = "deliveryfailure204@nyu.edu";
    await account(email);
    const code = await issue(email);
    const failing = await instance({ deliver: async () => { throw new Error("Synthetic delivery failure."); } });
    now += minute;
    await failing.recovery.requestReset({ email, ip: "failed-delivery" });
    await failing.recovery.idle();
    await verify(email, code, instances[1]);
  });

  it("fences a pending delivery when an existing code becomes a proof", async () => {
    const email = "fence204@nyu.edu";
    await account(email);
    const code = await issue(email);
    const started = latch();
    const release = latch();
    let pendingCode;
    const pending = await instance({ deliver: async (message) => {
      pendingCode = message.code;
      started.resolve();
      await release.promise;
    } });
    now += minute;
    await pending.recovery.requestReset({ email, ip: "pending-delivery" });
    await started.promise;
    try {
      const proof = await verify(email, code, instances[1]);
      release.resolve();
      await pending.recovery.idle();
      await rejectsStatus(() => verify(email, pendingCode, instances[1]), 400);
      await reset(proof.resetToken, instances[0]);
      assert.equal((await User.findOne({ email }).lean()).authVersion, 1);
    } finally { release.resolve(); }
  });

  it("stores only private digests and preserves address code history after active state removal", async () => {
    const email = "privatehistory204@nyu.edu";
    await account(email, false);
    const before = await User.findOne({ email }).select("+verification").lean();
    const code = await issue(email);
    const previous = await RecoveryState.findOne({}).select(stateFields).lean();
    now += 15 * minute;
    assert.equal(previous.expiresAt.getTime() >= initialTime + hour, true);
    // Simulate state cleanup separately from the address limiter's retained history.
    await RecoveryState.deleteMany({});
    const next = await issue(email, instances[1], "history-after-cleanup");
    assert.notEqual(next, code);
    const address = await RecoveryLimit.findOne({ scope: "request-address" }).select(limitFields).lean();
    assert.ok(address.recentCodes.some((entry) => entry.digest === previous.recentCodes[0].digest && entry.requestedAt === initialTime));
    assert.equal(address.recentCodes.length, 2);
    const proof = await verify(email, next, instances[1]);
    const raw = JSON.stringify(await Promise.all([
      connection.collection(collections.states).find({}).toArray(),
      connection.collection(collections.limits).find({}).toArray(),
    ]));
    for (const value of [email, code, next, proof.resetToken, password, replacement]) assert.equal(raw.includes(value), false);
    assert.deepEqual((await RecoveryState.findOne({})).toJSON(), {});
    for (const limit of await RecoveryLimit.find({})) assert.deepEqual(limit.toJSON(), {});
    const projected = await RecoveryState.findOne({}).lean();
    for (const field of ["active", "recentCodes", "addressDigest", "requestRevision"]) assert.equal(projected[field], undefined);
    await reset(proof.resetToken);
    const after = await User.findOne({ email }).select("+verification").lean();
    assert.equal(after.emailVerified, false);
    assert.deepEqual(after.verification, before.verification);
    assert.equal(after.authVersion, 1);
  });
});
