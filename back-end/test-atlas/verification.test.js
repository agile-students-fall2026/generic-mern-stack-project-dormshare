import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { after, before, beforeEach, describe, it } from "mocha";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { userSchema } from "../models/user.js";
import { verificationLimitSchema } from "../models/verificationLimit.js";
import { createVerification } from "../services/verification.js";
import { createAccounts } from "../services/accounts.js";

describe("Atlas signup verification (#239, explicit opt-in)", function () {
  this.timeout(60000);
  const prefix = `test239_${randomUUID().replaceAll("-", "")}`;
  const names = { users: `${prefix}_users`, limits: `${prefix}_limits` };
  const created = [];
  const secret = randomBytes(32).toString("hex");
  const email = "synthetic-verification239@nyu.edu";
  const ip = "test-direct-ip-239";
  let connection;
  let User;
  let VerificationLimit;
  let time;
  let sequence;
  let messages;

  function service(models = { User, VerificationLimit }, deliver = async (message) => { messages.push(message); }, shared = connection) {
    return createVerification({ database: { connection: shared, models }, secret,
      now: () => time, generateCode: () => String(++sequence).padStart(6, "0"), deliver });
  }

  const ask = (verification, address = email) => verification.request({ email: address, ip });
  const verify = (verification, code, address = email) => verification.verify({ email: address, code, ip });
  const latest = () => messages.at(-1).code;
  const wrong = (verification, code = "999999") => assert.rejects(verify(verification, code), error => error.status === 400);

  before(async () => {
    const uri = process.env.TEST_MONGODB_URI;
    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri))) {
      throw new Error("Set TEST_MONGODB_URI to a dedicated Atlas test database.");
    }
    connection = await connectDatabase({ uri });
    for (const name of Object.values(names)) {
      await connection.createCollection(name);
      created.push(name);
    }
    User = connection.model("Verification239User", userSchema, names.users);
    VerificationLimit = connection.model("Verification239Limit", verificationLimitSchema, names.limits);
    await Promise.all([User.init(), VerificationLimit.init()]);
  });

  beforeEach(async () => {
    for (const name of created) await connection.collection(name).deleteMany({});
    time = Date.now();
    sequence = 100000;
    messages = [];
    await User.create({ id: "account-verification239", kind: "registered", name: "Synthetic student",
      displayName: "Synthetic student", email, emailVerified: false, authVersion: 0,
      salt: "a".repeat(32), passwordHash: Buffer.alloc(32, 1) });
  });

  after(async () => {
    if (!connection) return;
    try {
      for (const name of created) await connection.collection(name).drop().catch(error => {
        if (error.code !== 26) throw new Error("Could not remove an isolated verification test collection.");
      });
    } finally { await connection.close(); }
  });

  it("persists private digests and consumes a code once across independent connections", async () => {
    const first = service();
    assert.equal((await ask(first)).delivery, "sent");
    const code = latest();
    const raw = await User.collection.findOne({ email });
    assert.match(raw.verification.active.digest, /^[a-f0-9]{64}$/);
    assert.notEqual(raw.verification.active.digest, code);
    assert.equal(Object.hasOwn(raw.verification, "code"), false);
    assert.equal(Object.hasOwn((await User.findOne({ email })).toJSON(), "verification"), false);
    const fresh = await connectDatabase({ uri: process.env.TEST_MONGODB_URI });
    try {
      const models = { User: fresh.model("FreshVerificationUser", userSchema, names.users),
        VerificationLimit: fresh.model("FreshVerificationLimit", verificationLimitSchema, names.limits) };
      const second = service(models, async () => {}, fresh);
      const results = await Promise.allSettled([verify(first, code), verify(second, code)]);
      assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
      assert.equal(results.filter(result => result.status === "rejected" && result.reason.status === 400).length, 1);
      const stored = await User.findOne({ email }).select("+verification +verificationDigest").lean();
      assert.equal(stored.emailVerified, true);
      assert.equal(stored.authVersion, 0);
      assert.equal(stored.verification, undefined);
      assert.equal(stored.verificationDigest, undefined);
    } finally { await fresh.close(); }
  });

  it("checks expiry before cleanup and persists five wrong attempts across reconstruction", async () => {
    const verification = service();
    await ask(verification);
    const expired = latest();
    time += 15 * 60000;
    await wrong(service(), expired);
    await ask(service());
    const code = latest();
    for (let index = 0; index < 5; index += 1) await wrong(service());
    await wrong(service(), code);
    assert.equal((await User.findOne({ email }).lean()).emailVerified, false);
    assert.equal(await User.countDocuments({ email }), 1, "Code expiry must never delete an account");
  });

  it("verifies a previously issued code in a fresh backend process", async () => {
    await ask(service());
    const result = await new Promise((resolve, reject) => {
      const child = fork(fileURLToPath(new URL("../test/helpers/verificationProcess.js", import.meta.url)), [], {
        env: { PATH: process.env.PATH, NODE_ENV: "test", TEST_MONGODB_URI: process.env.TEST_MONGODB_URI,
          VERIFICATION_TEST_PREFIX: prefix }, stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
      let outcome;
      const deadline = setTimeout(() => { child.kill(); reject(new Error("Isolated verification process timed out")); }, 30000);
      child.once("message", message => { outcome = message; });
      child.once("error", () => { clearTimeout(deadline); reject(new Error("Could not start isolated verification process")); });
      child.once("exit", () => {
        clearTimeout(deadline);
        if (outcome) resolve(outcome);
        else reject(new Error("Isolated verification process returned no result"));
      });
      child.send({ email, code: latest(), secret, time });
    });
    assert.deepEqual(result, { ok: true });
    assert.equal((await User.findOne({ email }).lean()).emailVerified, true);
  });

  it("shares resend cooldown and IP limits across service reconstruction", async () => {
    await ask(service());
    const firstCode = latest();
    await assert.rejects(ask(service()), error => error.status === 429 && error.retryAfter > 0);
    time += 60001;
    await ask(service());
    const secondCode = latest();
    assert.notEqual(firstCode, secondCode);
    await wrong(service(), firstCode);
    for (let index = 0; index < 9; index += 1) await wrong(service(), "malformed");
    await assert.rejects(verify(service(), secondCode), error => error.status === 429);
    time += 15 * 60000;
    await ask(service());
    assert.equal((await verify(service(), latest())).user.emailVerified, true);
  });

  it("preserves the active code and attempt count when a resend delivery fails", async () => {
    const verification = service();
    await ask(verification);
    const code = latest();
    await wrong(verification);
    const before = (await User.findOne({ email }).select("+verification").lean()).verification.active;
    time += 60001;
    const failed = service(undefined, async () => { throw new Error("Synthetic provider failure"); });
    assert.equal((await ask(failed)).delivery, "failed");
    const after = (await User.findOne({ email }).select("+verification").lean()).verification.active;
    assert.equal(after.digest, before.digest);
    assert.equal(after.attempts, before.attempts);
    assert.equal((await verify(service(), code)).user.emailVerified, true);
  });

  it("preserves signup verification through a persisted password change", async () => {
    await ask(service());
    const code = latest();
    const accounts = createAccounts({ User });
    const snapshot = await accounts.findByEmail(email);
    assert.equal(await accounts.changePassword(snapshot, { salt: "b".repeat(32), hash: Buffer.alloc(32, 2) }), true);
    assert.equal((await User.findOne({ email }).lean()).emailVerified, false);
    assert.equal((await verify(service(), code)).user.emailVerified, true);
    assert.equal((await User.findOne({ email }).lean()).authVersion, 1);
  });

  async function delayedRequest() {
    let release;
    let entered;
    const gate = new Promise(resolve => { release = resolve; });
    const reached = new Promise(resolve => { entered = resolve; });
    const verification = service(undefined, async message => {
      messages.push(message);
      entered();
      await gate;
    });
    const pending = ask(verification);
    await Promise.race([reached, new Promise((_, reject) => {
      const timer = setTimeout(() => { release(); reject(new Error("Synthetic delivery did not start")); }, 15000);
      timer.unref();
    })]);
    return { pending, release, code: latest() };
  }

  it("refuses a late successful delivery after a newer resend has activated", async () => {
    await ask(service());
    time += 60001;
    const delayed = await delayedRequest();
    try {
      time += 60001;
      await ask(service());
      const newest = latest();
      delayed.release();
      await delayed.pending;
      await wrong(service(), delayed.code);
      assert.equal((await verify(service(), newest)).user.emailVerified, true);
    } finally { delayed.release(); await delayed.pending; }
  });

  it("cannot restore signup state when verification finishes during a resend", async () => {
    await ask(service());
    const active = latest();
    time += 60001;
    const delayed = await delayedRequest();
    try {
      assert.equal((await verify(service(), active)).user.emailVerified, true);
      delayed.release();
      await delayed.pending;
      const stored = await User.findOne({ email }).select("+verification").lean();
      assert.equal(stored.emailVerified, true);
      assert.equal(stored.verification, undefined);
      await wrong(service(), delayed.code);
    } finally { delayed.release(); await delayed.pending; }
  });

  it("adds persistent admissions to a control row created before the privacy fix", async () => {
    await VerificationLimit.collection.insertOne({ scope: "control",
      keyDigest: createHash("sha256").update("dormshare-verification-control").digest("hex"),
      revision: 0, jobs: [] });
    const current = service();
    await current.resend({ email: "legacy-control-missing@nyu.edu", ip: "legacy-control-ip" });
    await current.idle();
    const stored = await VerificationLimit.findOne({ scope: "control" }).select("+admissions +jobs").lean();
    assert.equal(stored.admissions.length, 1);
    assert.equal(stored.jobs.length, 0);
    assert.equal(stored.expiresAt, undefined, "The shared control record must remain permanent");
  });

  for (const kind of ["unknown", "verified", "eligible"]) {
    it(`persists equal public admission capacity for ${kind} addresses across connections`, async () => {
      const row = index => ({ id: `account-admission-${index}`, kind: "registered", name: "Synthetic student",
        displayName: "Synthetic student", email: `admission-${index}@nyu.edu`, emailVerified: kind === "verified",
        authVersion: 0, salt: "a".repeat(32), passwordHash: Buffer.alloc(32, 1) });
      if (kind !== "unknown") await User.insertMany(Array.from({ length: 20 }, (_, index) => row(index)));
      await User.create({ ...row(20), emailVerified: false });
      await User.create({ ...row(21), emailVerified: true });
      const confirmation = { message: "If this email needs verification, a code will be sent.", retryAfterSeconds: 60 };
      const input = index => ({ email: `admission-${index}@nyu.edu`, ip: `atlas-admission-${index}` });
      for (let index = 0; index < 20; index += 1) {
        const current = service();
        assert.deepEqual(await current.resend(input(index)), confirmation);
        await current.idle();
      }
      const stored = await VerificationLimit.findOne({ scope: "control" }).select("+admissions +jobs").lean();
      assert.equal(stored.admissions.length, 20);
      assert.equal(stored.jobs.length, 0, "Completed delivery must release private leases only");
      if (kind !== "eligible") assert.equal(messages.length, 0);
      const fresh = await connectDatabase({ uri: process.env.TEST_MONGODB_URI });
      try {
        const models = { User: fresh.model("AdmissionFreshUser", userSchema, names.users),
          VerificationLimit: fresh.model("AdmissionFreshLimit", verificationLimitSchema, names.limits) };
        const current = service(models, async message => { messages.push(message); }, fresh);
        for (const index of [20, 21, 22]) {
          await assert.rejects(current.resend(input(index)), error => error.status === 503);
        }
        time += 24999;
        await assert.rejects(current.resend(input(23)), error => error.status === 503);
        time += 1;
        assert.deepEqual(await current.resend(input(24)), confirmation);
        await current.idle();
        const reopened = await VerificationLimit.findOne({ scope: "control" }).select("+admissions").lean();
        assert.equal(reopened.admissions.length, 1);
      } finally { await fresh.close(); }
    });
  }
});
