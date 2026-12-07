import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "mocha";
import { atlasDatabaseName, connectDatabase } from "../database/connection.js";
import { userSchema } from "../models/user.js";
import { listingSchema } from "../models/listing.js";
import { recoveryStateSchema, recoveryLimitSchema } from "../models/recovery.js";
import { demoFixtures } from "../seed/fixtures.js";
import { seedDatabase } from "../seed/index.js";
import { SeedError, seedDefinitions } from "../seed/prepare.js";
import { seedTestModels } from "../test/helpers/seedModels.js";

describe("Atlas account seed contribution (#199, explicit opt-in)", function () {
  this.timeout(60000);
  const prefix = `test199_accounts_${randomUUID().replaceAll("-", "")}`;
  const created = [];
  let connection;
  let models;
  let RecoveryState;
  let RecoveryLimit;
  const seed = () => seedDatabase({ database: { connection, models }, fixtures: demoFixtures() });
  const registered = (id) => ({ id, kind: "registered", name: "Synthetic registered student", displayName: "Synthetic registered student",
    campusArea: "Washington Square", email: `${id}@nyu.edu`, emailVerified: true, authVersion: 2,
    salt: "a".repeat(32), passwordHash: Buffer.alloc(32, 1), recoveryFence: randomUUID() });

  before(async () => {
    const uri = process.env.TEST_MONGODB_URI;
    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri))) {
      throw new Error("Set TEST_MONGODB_URI to a dedicated Atlas database named dormshare_test or dormshare_test_<suffix>.");
    }
    connection = await connectDatabase({ uri });
    for (const suffix of ["counters", ...seedDefinitions.map((definition) => definition.collection), "recoveryStates", "recoveryLimits"]) {
      const name = `${prefix}_${suffix}`;
      await connection.createCollection(name);
      created.push(name);
    }
    models = seedTestModels(connection, prefix);
    // Only accounts and listings use their production schemas here. Other
    // feature models remain explicit test adapters until their owners integrate.
    models.User = connection.model("RealAccountSeedUser", userSchema, `${prefix}_users`);
    models.Listing = connection.model("RealAccountSeedListing", listingSchema, `${prefix}_listings`);
    RecoveryState = connection.model("AccountSeedRecoveryState", recoveryStateSchema, `${prefix}_recoveryStates`);
    RecoveryLimit = connection.model("AccountSeedRecoveryLimit", recoveryLimitSchema, `${prefix}_recoveryLimits`);
    await Promise.all([...Object.values(models), RecoveryState, RecoveryLimit].map((Model) => Model.init()));
  });

  beforeEach(async () => {
    for (const name of created) await connection.collection(name).deleteMany({});
  });

  after(async () => {
    if (!connection) return;
    try {
      for (const name of created) await connection.collection(name).drop().catch((error) => {
        if (error.code !== 26) throw new Error("Could not remove an isolated account seed test collection.");
      });
    } finally { await connection.close(); }
  });

  it("seeds real demo accounts and listings twice without changing private accounts or recovery activity", async () => {
    const student = await models.User.create(registered("account-preserved-seed"));
    const time = Date.now();
    await RecoveryState.create({ userId: student.id, addressDigest: "b".repeat(64), requestRevision: randomUUID(),
      active: { kind: "grant", digest: "c".repeat(64), expiresAt: new Date(time + 5 * 60000), attempts: 0, authVersion: 2, salt: "a".repeat(32) },
      recentCodes: [{ digest: "e".repeat(64), requestedAt: time }], expiresAt: new Date(time + 3600000) });
    await RecoveryLimit.create({ scope: "verify-ip", keyDigest: "d".repeat(64), times: [time], expiresAt: new Date(time + 900000) });
    const before = {
      user: await models.User.collection.findOne({ id: student.id }),
      state: await RecoveryState.collection.findOne({ userId: student.id }),
      limit: await RecoveryLimit.collection.findOne({ scope: "verify-ip" }),
    };
    const first = await seed();
    assert.equal(first.users.inserted, 2);
    assert.equal(first.listings.inserted, 1);
    const demos = await models.User.find({ kind: "demo" }).select("+salt +passwordHash +verificationDigest +recoveryFence").lean();
    for (const demo of demos) for (const field of ["email", "salt", "passwordHash", "verificationDigest", "recoveryFence"]) {
      assert.equal(demo[field], undefined, `Demo seed must omit ${field}`);
    }
    await models.User.updateOne({ id: "owner-1" }, { $set: { displayName: "Edited sample name", authVersion: 7 } });
    await models.Listing.updateOne({ id: 1 }, { $set: { title: "Edited sample listing", status: "paused" } });
    const second = await seed();
    assert.equal(second.users.inserted, 0);
    assert.equal(second.listings.inserted, 0);
    assert.equal(await models.User.countDocuments(), 3);
    assert.equal((await models.User.findOne({ id: "owner-1" }).lean()).authVersion, 7);
    assert.equal((await models.User.findOne({ id: "owner-1" }).lean()).displayName, "Edited sample name");
    assert.equal((await models.Listing.findOne({ id: 1 }).lean()).status, "paused");
    const after = {
      user: await models.User.collection.findOne({ id: student.id }),
      state: await RecoveryState.collection.findOne({ userId: student.id }),
      limit: await RecoveryLimit.collection.findOne({ scope: "verify-ip" }),
    };
    assert.equal(isDeepStrictEqual(after, before), true, "Seed reruns must preserve private account and recovery records");
  });

  it("refuses a demo ID collision with a real registered account without inserting feature records", async () => {
    await models.User.create(registered("owner-1"));
    const before = await models.User.collection.findOne({ id: "owner-1" });
    await assert.rejects(seed(), SeedError);
    assert.equal(await models.User.countDocuments(), 1);
    assert.equal(await models.Listing.countDocuments(), 0);
    assert.equal(isDeepStrictEqual(await models.User.collection.findOne({ id: "owner-1" }), before), true);
  });
});
