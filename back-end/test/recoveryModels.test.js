import assert from "node:assert/strict";
import mongoose from "mongoose";
import { afterEach, beforeEach, describe, it } from "mocha";
import { createModels } from "../models/index.js";

const digest = "a".repeat(64);
const revision = "9c6fac57-c60a-4c07-b530-463953713ced";
const deadline = new Date("2030-01-01T00:00:00.000Z");
const active = () => ({ kind: "code", digest, expiresAt: deadline, attempts: 0,
  authVersion: 0, salt: "b".repeat(32) });
const state = () => ({ userId: "account-1", addressDigest: digest, requestRevision: revision,
  active: active(), recentCodes: [{ digest, requestedAt: 0 }], expiresAt: deadline });
const limit = () => ({ scope: "request-address", keyDigest: digest, times: [0],
  requestRevision: revision, recentCodes: [{ digest, requestedAt: 0 }], expiresAt: deadline });

describe("Private recovery models (#204)", () => {
  let connection;
  let models;
  beforeEach(() => { connection = mongoose.createConnection(); models = createModels(connection); });
  afterEach(async () => { await connection.close(); });

  it("registers both recovery models on the shared connection with stable collection names", async () => {
    assert.ok(models.RecoveryState, "RecoveryState must be registered");
    assert.ok(models.RecoveryLimit, "RecoveryLimit must be registered");
    const exported = await import("../models/recovery.js");
    assert.equal(models.RecoveryState.schema, exported.recoveryStateSchema);
    assert.equal(models.RecoveryLimit.schema, exported.recoveryLimitSchema);
    assert.equal(models.RecoveryState.collection.name, "recoveryStates");
    assert.equal(models.RecoveryLimit.collection.name, "recoveryLimits");
    assert.equal(createModels(connection).RecoveryState, models.RecoveryState);
    assert.equal(createModels(connection).RecoveryLimit, models.RecoveryLimit);
    assert.equal(mongoose.models.RecoveryState, undefined);
    assert.equal(mongoose.models.RecoveryLimit, undefined);
    const second = mongoose.createConnection();
    try { assert.notEqual(createModels(second).RecoveryState, models.RecoveryState); }
    finally { await second.close(); }
  });

  it("accepts bounded state with an optional code or grant and optional revision", async () => {
    for (const kind of ["code", "grant"]) {
      const document = new models.RecoveryState({ ...state(), active: { ...active(), kind, attempts: 5,
        authVersion: Number.MAX_SAFE_INTEGER }, recentCodes: Array.from({ length: 10 }, () => ({ digest, requestedAt: Number.MAX_SAFE_INTEGER })) });
      await document.validate();
      assert.equal(document.active._id, undefined);
      assert.equal(document.recentCodes[0]._id, undefined);
    }
    await new models.RecoveryState({ userId: "a".repeat(100), addressDigest: digest, expiresAt: deadline }).validate();
  });

  it("rejects invalid state identity, digests, revisions, deadlines and code history", async () => {
    for (const changes of [{ userId: undefined }, { userId: "" }, { userId: "a".repeat(101) },
      { addressDigest: undefined }, { addressDigest: "email@nyu.edu" }, { addressDigest: "A".repeat(64) },
      { requestRevision: "invalid" }, { expiresAt: undefined }, { expiresAt: "invalid" },
      { recentCodes: Array.from({ length: 11 }, () => ({ digest, requestedAt: 0 })) },
      { recentCodes: [{ digest: "bad", requestedAt: 0 }] }, { recentCodes: [{ digest }] },
      ...[-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity].map((requestedAt) => ({ recentCodes: [{ digest, requestedAt }] }))]) {
      await assert.rejects(new models.RecoveryState({ ...state(), ...changes }).validate(), JSON.stringify(changes));
    }
  });

  it("rejects incomplete or invalid active credentials and attempt counts", async () => {
    for (const changes of [{ kind: "other" }, { digest: "bad" }, { salt: "bad" }, { expiresAt: "bad" },
      ...["kind", "digest", "salt", "expiresAt", "attempts", "authVersion"].map((key) => ({ [key]: undefined })),
      ...[-1, 1.5, 6, Infinity].map((attempts) => ({ attempts })),
      ...[-1, 1.5, Number.MAX_SAFE_INTEGER + 1, Infinity].map((authVersion) => ({ authVersion }))]) {
      await assert.rejects(new models.RecoveryState({ ...state(), active: { ...active(), ...changes } }).validate());
    }
  });

  it("accepts each limiter scope and a permanent bounded control record", async () => {
    for (const scope of ["request-ip", "request-address", "verify-ip"]) {
      await new models.RecoveryLimit({ ...limit(), scope, times: Array(20).fill(Number.MAX_SAFE_INTEGER),
        recentCodes: Array.from({ length: 10 }, () => ({ digest, requestedAt: 0 })) }).validate();
    }
    const control = new models.RecoveryLimit({ scope: "control", keyDigest: digest,
      admissions: Array(20).fill(0), jobs: Array.from({ length: 20 }, () => ({ id: revision, expiresAt: 0 })) });
    await control.validate();
    assert.equal(control.revision, 0);
    assert.equal(control.expiresAt, undefined);
    assert.equal(control.jobs[0]._id, undefined);
  });

  it("rejects invalid limiter keys, bounds, histories and missing cleanup deadlines", async () => {
    for (const changes of [{ scope: undefined }, { scope: "other" }, { keyDigest: undefined },
      { keyDigest: "127.0.0.1" }, { requestRevision: "invalid" }, { expiresAt: undefined },
      { expiresAt: "invalid" }, { times: Array(21).fill(0) },
      ...[-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity].map((time) => ({ times: [time] })),
      { recentCodes: Array.from({ length: 11 }, () => ({ digest, requestedAt: 0 })) },
      { recentCodes: [{ digest: "bad", requestedAt: 0 }] }, { recentCodes: [{ digest, requestedAt: -1 }] }]) {
      await assert.rejects(new models.RecoveryLimit({ ...limit(), ...changes }).validate());
    }
  });

  it("rejects invalid control revisions, admission timestamps and job leases", async () => {
    const control = { scope: "control", keyDigest: digest };
    for (const changes of [...[-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity].map((revision) => ({ revision })),
      { admissions: Array(21).fill(0) },
      ...[-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity].map((value) => ({ admissions: [value] })),
      { jobs: Array.from({ length: 21 }, () => ({ id: revision, expiresAt: 0 })) },
      { jobs: [{ id: "invalid", expiresAt: 0 }] }, { jobs: [{ expiresAt: 0 }] },
      { jobs: [{ id: revision }] },
      ...[-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity].map((expiresAt) => ({ jobs: [{ id: revision, expiresAt }] }))]) {
      await assert.rejects(new models.RecoveryLimit({ ...control, ...changes }).validate());
    }
  });

  it("hides recovery fields from default selection and serializes only an empty public object", () => {
    for (const [Model, data, fields] of [[models.RecoveryState, state(), ["addressDigest", "requestRevision", "active", "recentCodes"]],
      [models.RecoveryLimit, limit(), ["keyDigest", "times", "requestRevision", "recentCodes", "admissions", "jobs"]]]) {
      const document = new Model(data);
      assert.deepEqual(document.toJSON(), {});
      assert.equal(JSON.stringify(document), "{}");
      for (const field of fields) assert.equal(Model.schema.path(field).options.select, false, field);
      assert.equal(Model.schema.options.id, false);
      assert.equal(Model.schema.options.bufferCommands, false);
      assert.equal(Model.schema.options.strict, "throw");
      for (const field of ["code", "proof", "email", "ip", "password"]) {
        assert.equal(Model.schema.path(field), undefined);
        assert.throws(() => new Model({ ...data, [field]: "raw-secret" }), /strict mode/);
      }
    }
  });

  it("rejects raw credentials nested in active state, history and control jobs", async () => {
    await assert.rejects(new models.RecoveryState({ ...state(), active: { ...active(), code: "12345678" } }).validate());
    await assert.rejects(new models.RecoveryState({ ...state(), recentCodes: [{ digest, requestedAt: 0, code: "12345678" }] }).validate());
    await assert.rejects(new models.RecoveryLimit({ scope: "control", keyDigest: digest,
      jobs: [{ id: revision, expiresAt: 0, email: "student@nyu.edu" }] }).validate());
  });

  it("keeps unique keys and independent TTL indexes off User", () => {
    const stateIndexes = models.RecoveryState.schema.indexes();
    const limitIndexes = models.RecoveryLimit.schema.indexes();
    assert.ok(stateIndexes.some(([keys, options]) => keys.userId === 1 && options.unique));
    assert.ok(stateIndexes.some(([keys, options]) => keys["active.digest"] === 1 && options.unique &&
      options.partialFilterExpression?.["active.kind"] === "grant"));
    assert.ok(stateIndexes.some(([keys]) => keys.addressDigest === 1));
    assert.ok(limitIndexes.some(([keys, options]) => keys.scope === 1 && keys.keyDigest === 1 && options.unique));
    assert.ok(limitIndexes.some(([keys]) => keys.scope === 1 && keys.expiresAt === 1));
    for (const indexes of [stateIndexes, limitIndexes]) {
      assert.ok(indexes.some(([keys, options]) => keys.expiresAt === 1 && Object.keys(keys).length === 1 && options.expireAfterSeconds === 0));
    }
    assert.ok(models.User.schema.indexes().every(([, options]) => options.expireAfterSeconds === undefined));
  });

  it("keeps an optional User recovery fence private and rejects it on demo accounts", async () => {
    const registered = { id: "account-test", kind: "registered", name: "Student", displayName: "Student",
      email: " STUDENT@NYU.EDU ", salt: "a".repeat(32), passwordHash: Buffer.alloc(32), recoveryFence: revision };
    const user = new models.User(registered);
    await user.validate();
    assert.equal(user.recoveryFence, revision);
    assert.equal(user.email, "student@nyu.edu");
    assert.equal(models.User.schema.path("recoveryFence").options.select, false);
    assert.equal(Object.hasOwn(user.toJSON(), "recoveryFence"), false);
    await new models.User({ ...registered, recoveryFence: undefined }).validate();
    await assert.rejects(new models.User({ ...registered, recoveryFence: "invalid" }).validate());
    await assert.rejects(new models.User({ id: "demo-1", kind: "demo", name: "Demo", displayName: "Demo",
      recoveryFence: revision }).validate());
  });
});
