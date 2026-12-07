import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "mocha";
import { loadEnvironment } from "../config.js";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { userSchema } from "../models/user.js";
import { listingSchema } from "../models/listing.js";
import { counterSchema } from "../models/counter.js";
import { recoveryStateSchema, recoveryLimitSchema } from "../models/recovery.js";
import { verificationLimitSchema } from "../models/verificationLimit.js";
import { createIdAllocator, reserveIds } from "../database/allocateId.js";
import { createTestApp as createApp } from "../test/helpers/app.js";
import { mockData } from "../test/fixtures.js";
import { startTestServer } from "../test/helpers/server.js";

loadEnvironment({ directory: fileURLToPath(new URL("../", import.meta.url)) });

describe("Atlas account persistence (#201, explicit opt-in)", function () {
  this.timeout(60000);
  const collection = `test201_${randomUUID().replaceAll("-", "")}_users`;
  const messages = [];
  const data = mockData();
  const password = "Synthetic account password 201";
  const recoverySecret = randomBytes(32).toString("hex");
  let uri;
  let connection;
  let User;
  let RecoveryState;
  let RecoveryLimit;
  let VerificationLimit;
  let app;
  let server;
  const listingCollection = collection.replace(/_users$/, "_listings");
  const counterCollection = collection.replace(/_users$/, "_counters");
  const recoveryStateCollection = collection.replace(/_users$/, "_recovery_states");
  const recoveryLimitCollection = collection.replace(/_users$/, "_recovery_limits");
  const verificationLimitCollection = collection.replace(/_users$/, "_verification_limits");
  const created = [];

  const bind = () => {
    User = connection.model("Account201", userSchema, collection);
    RecoveryState = connection.model("AccountRecoveryState201", recoveryStateSchema, recoveryStateCollection);
    RecoveryLimit = connection.model("AccountRecoveryLimit201", recoveryLimitSchema, recoveryLimitCollection);
    VerificationLimit = connection.model("AccountVerificationLimit201", verificationLimitSchema, verificationLimitCollection);
  };

  before(async () => {
    uri = process.env.TEST_MONGODB_URI;
    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri))) {
      throw new Error("Set TEST_MONGODB_URI to a dedicated Atlas database named dormshare_test or dormshare_test_<suffix>.");
    }
    connection = await connectDatabase({ uri });
    for (const name of [collection, listingCollection, counterCollection, recoveryStateCollection, recoveryLimitCollection, verificationLimitCollection]) {
      await connection.createCollection(name);
      created.push(name);
    }
    bind();
    const Listing = connection.model("TestListing", listingSchema, listingCollection);
    const Counter = connection.model("TestCounter", counterSchema, counterCollection);
    await Promise.all([User.init(), Listing.init(), Counter.init(), RecoveryState.init(), RecoveryLimit.init(), VerificationLimit.init()]);
    await reserveIds(Counter, "listing", 0);
    app = createApp({ database: { connection, models: { User, Listing, RecoveryState, RecoveryLimit, VerificationLimit }, allocateId: createIdAllocator(Counter) }, demoLogin: true,
      store: { load: async () => data }, recovery: { secret: recoverySecret, deliver: async (message) => { messages.push(message); } } });
    server = await startTestServer(app);
  });

  after(async () => {
    try {
      await app?.locals.recovery.idle();
      await server?.close();
    } finally {
      try {
        if (connection) for (const name of created) await connection.collection(name).drop().catch((error) => {
          if (error.code !== 26) throw new Error("Could not remove the isolated account test collection.");
        });
      } finally { await connection?.close(); }
    }
  });

  async function request(method, path, body, token) {
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  async function signup(email, verify = true, suppliedPassword = password) {
    const created = await request("POST", "/auth/signup", { fullName: "Synthetic student", email, password: suppliedPassword });
    assert.equal(created.status, 201);
    if (verify) assert.equal((await request("POST", "/auth/verify", { email, code: app.locals.verificationMessages.filter((message) => message.to === email).at(-1).code })).status, 200);
    return created.body;
  }

  const login = (email, suppliedPassword = password) => request("POST", "/auth/login", { email, password: suppliedPassword });

  async function reset(email) {
    assert.equal((await request("POST", "/auth/forgot-password", { email })).status, 202);
    await app.locals.recovery.idle();
    const message = messages.filter((item) => item.kind === "password-reset" && item.to === email).at(-1);
    assert.ok(message && /^\d{8}$/.test(message.code), "A synthetic adapter must capture the recovery code.");
    const proof = await request("POST", "/auth/verify-reset-code", { email, code: message.code });
    assert.equal(proof.status, 200);
    const resetPassword = "Synthetic replacement password 201";
    assert.equal((await request("POST", "/auth/reset-password", { resetToken: proof.body.resetToken, password: resetPassword })).status, 200);
    assert.equal((await request("POST", "/auth/reset-password", { resetToken: proof.body.resetToken, password: resetPassword })).status, 400);
    return resetPassword;
  }

  it("rejects concurrent normalized-email duplicates through the real unique index", async () => {
    const responses = await Promise.all(["duplicate201@nyu.edu", " DUPLICATE201@NYU.EDU "].map((email) =>
      request("POST", "/auth/signup", { fullName: "Synthetic student", email, password })));
    assert.deepEqual(responses.map((item) => item.status).sort(), [201, 409]);
    assert.equal(await User.countDocuments({ email: "duplicate201@nyu.edu" }), 1);
    const response = responses.find((item) => item.status === 409);
    assert.deepEqual(response.body, { error: "An account with this email already exists." });
  });

  it("atomically consumes a signup code once and never exposes private account fields", async () => {
    const email = "verification201@nyu.edu";
    const account = await signup(email, false);
    assert.equal((await login(email)).status, 403);
    const results = await Promise.all(Array.from({ length: 2 }, () => request("POST", "/auth/verify", {
      email, code: app.locals.verificationMessages.filter((message) => message.to === email).at(-1).code,
    })));
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 400]);
    const signedIn = await login(email);
    assert.equal(signedIn.status, 200);
    for (const user of [account.user, signedIn.body.user, results.find((result) => result.status === 200).body.user]) {
      assert.deepEqual(Object.keys(user).sort(), ["campusArea", "displayName", "email", "emailVerified", "id"]);
    }
    const stored = await User.findOne({ id: account.user.id }).select("+salt +passwordHash +verificationDigest").lean();
    assert.ok(stored.salt && stored.passwordHash && stored.verificationDigest === undefined);
    assert.equal(app.locals.auth.credentials.size, 0);
  });

  it("isolates profiles and authorizes only persisted demo kind", async () => {
    const first = await signup("first201@nyu.edu");
    const second = await signup("second201@nyu.edu");
    const firstSession = await login("first201@nyu.edu");
    assert.equal((await request("PUT", "/users/me", { displayName: "Ignored", campusArea: "Library" })).status, 401);
    const updated = await request("PUT", "/users/me", { displayName: "Changed profile", campusArea: "Library", id: second.user.id }, firstSession.body.token);
    assert.equal(updated.status, 200);
    assert.ok(updated.body.user.id === first.user.id);
    assert.ok((await User.findOne({ id: second.user.id }).lean()).displayName === "Synthetic student");
    assert.equal((await request("POST", "/auth/demo-login", { userId: "student-2" })).status, 404);
    assert.equal((await request("POST", "/auth/demo-login", { userId: first.user.id })).status, 404);
    await User.create({ id: "owner-1", kind: "demo", name: "Persisted sample", displayName: "Persisted sample", campusArea: "Library" });
    const demo = await request("POST", "/auth/demo-login", { userId: "owner-1" });
    assert.equal(demo.status, 200);
    assert.ok(demo.body.user.isDemo === true && demo.body.user.email === "");
    assert.equal((await request("PUT", "/users/me", { displayName: "Changed", campusArea: "Library" }, demo.body.token)).status, 403);
    const storedDemo = await User.findOne({ id: "owner-1" }).select("+salt +passwordHash").lean();
    assert.ok(!storedDemo.email && !storedDemo.salt && !storedDemo.passwordHash);
  });

  it("allows one conditional password write and rejects a stale account snapshot", async () => {
    const email = "revision201@nyu.edu";
    await signup(email);
    const accounts = app.locals.accounts;
    const snapshots = await Promise.all([accounts.findByEmail(email), accounts.findByEmail(email)]);
    const changes = snapshots.map(() => {
      const salt = randomBytes(16).toString("hex");
      return { salt, hash: scryptSync("Synthetic revision password", salt, 32) };
    });
    const changed = await Promise.all(snapshots.map((snapshot, index) => accounts.changePassword(snapshot, changes[index])));
    assert.deepEqual(changed.sort(), [false, true]);
    assert.equal((await User.findOne({ email }).lean()).authVersion, 1);
    assert.equal(await accounts.isCurrent(snapshots[0]), false);
    assert.equal(await accounts.changePassword(snapshots[0], changes[0]), false);
  });

  it("persists password resets, preserves verification and invalidates only the target sessions", async () => {
    const email = "reset201@nyu.edu";
    await signup(email);
    await signup("otherreset201@nyu.edu");
    const old = await login(email);
    const another = await login("otherreset201@nyu.edu");
    const replacement = await reset(email);
    assert.equal((await login(email)).status, 401);
    assert.equal((await login(email, replacement)).status, 200);
    assert.equal((await request("GET", "/users/me", undefined, old.body.token)).status, 401);
    assert.equal((await request("GET", "/users/me", undefined, another.body.token)).status, 200);
    const changed = await User.findOne({ email }).lean();
    assert.ok(changed.emailVerified && changed.authVersion === 1);

    const unverified = "unverified201@nyu.edu";
    const pending = await signup(unverified, false);
    const before = await User.findOne({ email: unverified }).select("+verification").lean();
    const unverifiedPassword = await reset(unverified);
    const after = await User.findOne({ email: unverified }).select("+verification").lean();
    assert.ok(after.emailVerified === false && after.authVersion === 1);
    assert.deepEqual(after.verification, before.verification);
    assert.equal((await login(unverified, unverifiedPassword)).status, 403);
    assert.equal((await request("POST", "/auth/verify", { email: unverified, code: app.locals.verificationMessages.filter((message) => message.to === unverified).at(-1).code })).status, 200);
    assert.equal((await login(unverified, unverifiedPassword)).status, 200);
  });

  it("keeps the public directory private while unmigrated feature mutations remain shared", async () => {
    await signup("directory201@nyu.edu");
    const signedIn = await login("directory201@nyu.edu");
    const response = await request("GET", "/mock-data", undefined, signedIn.body.token);
    assert.equal(response.status, 200);
    for (const user of response.body.users.filter((user) => user.id.startsWith("account-"))) {
      assert.deepEqual(Object.keys(user).sort(), ["id", "name"]);
      const stored = await User.findOne({ id: user.id }).select("displayName").lean();
      assert.equal(user.name, stored.displayName);
    }
    const listing = await request("POST", "/listings", { title: "Synthetic lamp", category: "Study supplies",
      description: "Synthetic listing.", price: 5, rentalTerms: "Return clean." }, signedIn.body.token);
    assert.equal(listing.status, 201);
    const loaded = await app.locals.mockDataStore.load();
    assert.ok(loaded.listings === data.listings && loaded.rentals === data.rentals && loaded.conversations === data.conversations);
    assert.ok(!data.listings.some((record) => record.ownerId === signedIn.body.user.id));
    assert.ok((await request("GET", "/listings/mine", undefined, signedIn.body.token)).body.some((record) => record.id === listing.body.id));
  });

  it("retains signup, verification and profile changes after a fresh backend process", async () => {
    const account = await signup("process201@nyu.edu", true, "Synthetic persistence password 201");
    const signedIn = await login("process201@nyu.edu", "Synthetic persistence password 201");
    const changed = await request("PUT", "/users/me", { displayName: "Persistent profile", campusArea: "Brooklyn" }, signedIn.body.token);
    assert.equal(changed.status, 200);
    await app.locals.recovery.idle();
    await server.close();
    server = undefined;
    await connection.close();
    connection = undefined;
    try {
      const result = await new Promise((resolve, reject) => {
        const child = fork(fileURLToPath(new URL("../test/helpers/accountProcess.js", import.meta.url)), [], {
          env: { PATH: process.env.PATH, NODE_ENV: "test", TEST_MONGODB_URI: uri, ACCOUNT_TEST_COLLECTION: collection },
          stdio: ["ignore", "ignore", "ignore", "ipc"],
        });
        const deadline = setTimeout(() => { child.kill(); reject(new Error("Isolated account process timed out.")); }, 30000);
        let result;
        child.once("message", (message) => { result = message; });
        child.once("error", () => { clearTimeout(deadline); reject(new Error("Could not start the isolated account process.")); });
        child.once("exit", () => {
          clearTimeout(deadline);
          if (result) resolve(result);
          else reject(new Error("Isolated account process ended without a result."));
        });
        child.send({ id: account.user.id, displayName: "Persistent profile" });
      });
      assert.deepEqual(result, { ok: true });
    } finally {
      connection = await connectDatabase({ uri });
      bind();
      await Promise.all([User.init(), RecoveryState.init(), RecoveryLimit.init(), VerificationLimit.init()]);
    }
  });
});
