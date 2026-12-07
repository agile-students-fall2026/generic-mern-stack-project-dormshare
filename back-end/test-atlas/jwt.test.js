import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { after, before, beforeEach, describe, it } from "mocha";
import { createApp } from "../app.js";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { userSchema } from "../models/user.js";
import { listingSchema } from "../models/listing.js";
import { counterSchema } from "../models/counter.js";
import { recoveryStateSchema, recoveryLimitSchema } from "../models/recovery.js";
import { verificationLimitSchema } from "../models/verificationLimit.js";
import { createIdAllocator, reserveIds } from "../database/allocateId.js";
import { createTokenService } from "../services/tokens.js";
import { mockData } from "../test/fixtures.js";
import { startTestServer } from "../test/helpers/server.js";

describe("Atlas JWT authorization (#202, explicit opt-in)", function () {
  this.timeout(60000);
  const collection = `test202_${randomUUID().replaceAll("-", "")}_users`;
  const secret = randomBytes(32).toString("hex");
  const recoverySecret = randomBytes(32).toString("hex");
  const password = "Synthetic JWT account password 202";
  const initialTime = Math.floor(Date.now() / 1000) * 1000;
  const data = mockData();
  const messages = [];
  const apps = [];
  const servers = [];
  let now = initialTime;
  let featureReads = 0;
  let connection;
  let User;
  let uri;
  const listingCollection = collection.replace(/_users$/, "_listings");
  const counterCollection = collection.replace(/_users$/, "_counters");
  const recoveryStateCollection = collection.replace(/_users$/, "_recovery_states");
  const recoveryLimitCollection = collection.replace(/_users$/, "_recovery_limits");
  const verificationLimitCollection = collection.replace(/_users$/, "_verification_limits");
  const created = [];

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
    User = connection.model("Jwt202", userSchema, collection);
    const Listing = connection.model("TestListing", listingSchema, listingCollection);
    const Counter = connection.model("TestCounter", counterSchema, counterCollection);
    const RecoveryState = connection.model("JwtRecoveryState202", recoveryStateSchema, recoveryStateCollection);
    const RecoveryLimit = connection.model("JwtRecoveryLimit202", recoveryLimitSchema, recoveryLimitCollection);
    const VerificationLimit = connection.model("JwtVerificationLimit202", verificationLimitSchema, verificationLimitCollection);
    await Promise.all([User.init(), Listing.init(), Counter.init(), RecoveryState.init(), RecoveryLimit.init(), VerificationLimit.init()]);
    await reserveIds(Counter, "listing", 0);
    for (let index = 0; index < 2; index += 1) {
      const app = createApp({
        database: { connection, models: { User, Listing, RecoveryState, RecoveryLimit, VerificationLimit }, allocateId: createIdAllocator(Counter) },
        tokens: createTokenService({ secret, now: () => now }),
        store: { load: async () => { featureReads += 1; return data; } },
        recovery: { secret: recoverySecret, now: () => now, deliver: async (message) => { messages.push(message); } },
      });
      apps.push(app);
      servers.push(await startTestServer(app));
    }
  });
  beforeEach(() => { now = initialTime; });
  after(async () => {
    try {
      for (const app of apps) await app.locals.recovery.idle();
      for (const server of servers) await server.close();
    } finally {
      try {
        if (connection) for (const name of created) await connection.collection(name).drop().catch((error) => {
          if (error.code !== 26) throw new Error("Could not remove the isolated JWT test collection.");
        });
      } finally { await connection?.close(); }
    }
  });

  async function request(method, path, body, token, target = servers[0]) {
    const response = await fetch(`${target.baseUrl}/api${path}`, {
      method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  async function account(email) {
    const signup = await request("POST", "/auth/signup", { fullName: "Synthetic JWT student", email, password });
    assert.equal(signup.status, 201);
    assert.equal((await request("POST", "/auth/verify", { email, code: messages.filter((message) => message.kind === "email-verification" && message.to === email).at(-1).code })).status, 200);
    const login = await request("POST", "/auth/login", { email, password });
    assert.equal(login.status, 200);
    assert.equal(typeof login.body.token, "string");
    assert.equal(login.body.token.split(".").length, 3);
    return login.body;
  }

  async function reset(email) {
    assert.equal((await request("POST", "/auth/forgot-password", { email })).status, 202);
    await apps[0].locals.recovery.idle();
    const delivered = messages.filter((message) => message.kind === "password-reset" && message.to === email).at(-1);
    assert.ok(delivered && /^[0-9]{8}$/.test(delivered.code), "Synthetic delivery must capture the reset code.");
    const proof = await request("POST", "/auth/verify-reset-code", { email, code: delivered.code });
    assert.equal(proof.status, 200);
    assert.equal((await request("POST", "/auth/reset-password", {
      resetToken: proof.body.resetToken, password: "Synthetic replacement JWT password 202",
    })).status, 200);
  }

  function freshProcess(token) {
    return new Promise((resolve, reject) => {
      const child = fork(fileURLToPath(new URL("../test/helpers/jwtProcess.js", import.meta.url)), [], {
        env: { NODE_ENV: "test", TEST_MONGODB_URI: uri, JWT_TEST_COLLECTION: collection, JWT_SECRET: secret },
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
      const deadline = setTimeout(() => { child.kill(); reject(new Error("Isolated JWT process timed out.")); }, 30000);
      let result;
      child.once("message", (message) => { result = message; });
      child.once("error", () => { clearTimeout(deadline); reject(new Error("Could not start the isolated JWT process.")); });
      child.once("exit", () => {
        clearTimeout(deadline);
        if (result) resolve(result);
        else reject(new Error("Isolated JWT process ended without a result."));
      });
      child.send({ token, now });
    });
  }

  it("uses the persisted JWT identity for private routes and ownership", async () => {
    const owner = await account("owner202@nyu.edu");
    const other = await account("other202@nyu.edu");
    const reads = featureReads;
    assert.equal((await request("POST", "/listings", {})).status, 401);
    assert.equal(featureReads, reads);
    const profile = await request("GET", "/users/me", undefined, owner.token);
    assert.equal(profile.status, 200);
    assert.equal(profile.body.user.id, owner.user.id);
    const listing = await request("POST", "/listings", { title: "Synthetic JWT lamp", category: "Study supplies",
      description: "An isolated authorization fixture.", price: 5, rentalTerms: "Return clean." }, owner.token);
    assert.equal(listing.status, 201);
    assert.equal(listing.body.ownerId, owner.user.id);
    assert.equal(listing.body.status, "draft");
    assert.equal(listing.body._id, undefined);
    assert.equal(listing.body.__v, undefined);
    assert.equal(listing.body.createdAt, undefined);

    const path = `/listings/${listing.body.id}`;
    const details = {
      title: "Updated lamp", category: "Study supplies",
      description: "Updated description.", price: 8,
      rentalTerms: "Return clean.",
    };

    assert.equal((await request("PUT", path, details, other.token)).status, 403);
    assert.equal((await request("PUT", path, { ...details, price: -1 }, owner.token)).status, 400);
    assert.equal((await request("PUT", path, {
      ...details, ownerId: other.user.id,
    }, owner.token)).status, 200);

    const mine = await request("GET", "/listings/mine", undefined, owner.token, servers[1]);
    assert.equal(mine.status, 200);
    assert.equal(mine.body[0].title, details.title);
    assert.equal(mine.body[0].price, 8);
    assert.equal(mine.body[0].ownerId, owner.user.id);
    assert.deepEqual((await request("GET", "/listings/mine", undefined, other.token)).body, []);

    const concurrent = await Promise.all(Array.from({ length: 5 }, () =>
      request("POST", "/listings", details, owner.token)));
    assert.ok(concurrent.every((result) => result.status === 201));
    assert.equal(new Set([listing.body.id, ...concurrent.map((result) => result.body.id)]).size, 6);

    assert.equal((await request("PATCH", `/listings/${listing.body.id}/status`, { status: "published" }, other.token)).status, 403);
    assert.equal((await request("PATCH", `/listings/${listing.body.id}/status`, { status: "published" }, owner.token)).status, 200);
    assert.equal((await request("PATCH", `${path}/status`, { status: "paused" }, owner.token)).status, 200);

    const fresh = await connectDatabase({ uri });
    try {
      const stored = await fresh.collection(listingCollection).findOne({ id: listing.body.id });
      assert.equal(stored.status, "paused");
      assert.equal(stored.title, details.title);
      assert.equal(stored.ownerId, owner.user.id);
      assert.ok(stored.createdAt instanceof Date);
      assert.ok(stored.updatedAt instanceof Date);
    } finally {
      await fresh.close();
    }
    assert.equal(featureReads, reads);

    assert.equal((await request("PUT", "/users/me", { displayName: "My own profile", campusArea: "Library", id: owner.user.id }, other.token)).status, 200);
    assert.equal((await User.findOne({ id: owner.user.id }).lean()).displayName, "Synthetic JWT student");
    assert.equal((await User.findOne({ id: other.user.id }).lean()).displayName, "My own profile");
  });


  it("queries persisted public listings and filters discovery results (#206)", async () => {
    const owner = await account("discovery206@nyu.edu");
    const reads = featureReads;
    const details = {
      title: "Discovery [206]", category: "Study supplies",
      description: "Marker for search.", price: 5,
      rentalTerms: "Return clean.",
    };

    const first = await request("POST", "/listings", details, owner.token);
    const second = await request("POST", "/listings", {
      ...details, title: "Discovery X206Y", category: "Appliances",
    }, owner.token);
    const draft = await request("POST", "/listings", details, owner.token);

    assert.ok([first, second, draft].every((result) => result.status === 201));

    for (const result of [first, second]) {
      assert.equal((await request("PATCH", `/listings/${result.body.id}/status`,
        { status: "published" }, owner.token)).status, 200);
    }

    const search = await request("GET", "/listings?search=discovery");
    assert.equal(search.status, 200);
    assert.deepEqual(search.body.map((item) => item.id), [second.body.id, first.body.id]);

    const literal = await request("GET", "/listings?search=%20%5B206%5D%20MARKER%20");
    assert.deepEqual(literal.body.map((item) => item.id), [first.body.id]);

    const filtered = await request("GET", "/listings?search=discovery&category=Appliances");
    assert.deepEqual(filtered.body.map((item) => item.id), [second.body.id]);

    assert.deepEqual((await request("GET", "/listings?search=no-match-206")).body, []);
    assert.equal((await request("GET", "/listings?category=Other")).status, 400);
    assert.equal((await request("GET", "/listings?search=a&search=b")).status, 400);

    const item = await request("GET", `/listings/${first.body.id}`);
    assert.equal(item.status, 200);
    assert.equal(item.body.status, "published");
    assert.equal(item.body._id, undefined);
    assert.equal(item.body.createdAt, undefined);

    for (const id of [draft.body.id, "999999", "01", "invalid"]) {
      assert.equal((await request("GET", `/listings/${id}`)).status, 404);
    }

    assert.equal((await request("PATCH", `/listings/${first.body.id}/status`,
      { status: "paused" }, owner.token)).status, 200);

    assert.equal((await request("GET", `/listings/${first.body.id}`)).status, 404);
    assert.deepEqual((await request("GET", "/listings?search=discovery")).body
      .map((item) => item.id), [second.body.id]);

    assert.equal(featureReads, reads);
  });

  it("rejects exact expiry, a different signing key and a missing persisted identity", async () => {
    const signedIn = await account("expiry202@nyu.edu");
    const different = createTokenService({ secret: randomBytes(32).toString("hex"), now: () => now });
    const forged = await different.issue({ id: signedIn.user.id, authVersion: 0 });
    assert.equal((await request("GET", "/users/me", undefined, forged)).status, 401);
    const missing = await apps[0].locals.tokens.issue({ id: "account-missing-202", authVersion: 0 });
    assert.equal((await request("GET", "/users/me", undefined, missing)).status, 401);
    now += 3600000 - 1;
    assert.equal((await request("GET", "/users/me", undefined, signedIn.token)).status, 200);
    now += 1;
    assert.equal((await request("GET", "/users/me", undefined, signedIn.token)).status, 401);
  });

  it("revokes a reset user's JWT across independent apps while preserving another user's JWT", async () => {
    const email = "reset202@nyu.edu";
    const target = await account(email);
    const other = await account("unaffected202@nyu.edu");
    assert.equal((await request("GET", "/users/me", undefined, target.token, servers[1])).status, 200);
    await reset(email);
    assert.equal((await User.findOne({ id: target.user.id }).lean()).authVersion, 1);
    for (const server of servers) {
      assert.equal((await request("GET", "/users/me", undefined, target.token, server)).status, 401);
      assert.equal((await request("GET", "/users/me", undefined, other.token, server)).status, 200);
    }
    assert.equal((await request("POST", "/auth/login", { email, password })).status, 401);
    const replacement = await request("POST", "/auth/login", { email, password: "Synthetic replacement JWT password 202" });
    assert.equal(replacement.status, 200);
    assert.equal((await request("GET", "/users/me", undefined, replacement.body.token, servers[1])).status, 200);
  });

  it("accepts the same JWT in a fresh backend process until a persisted reset changes its version", async () => {
    const email = "process202@nyu.edu";
    const signedIn = await account(email);
    assert.deepEqual(await freshProcess(signedIn.token), { status: 200, id: signedIn.user.id });
    await reset(email);
    assert.deepEqual(await freshProcess(signedIn.token), { status: 401, id: null });
  });
});
