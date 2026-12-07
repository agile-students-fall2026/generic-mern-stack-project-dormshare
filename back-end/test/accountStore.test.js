import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "mocha";

import { createAccounts } from "../services/accounts.js";
const input = () => ({ id: "account-test", name: "Test Student", displayName: "Test Student",
  email: "student@nyu.edu", campusArea: "", emailVerified: false });
const credentials = () => ({ salt: "a".repeat(32), hash: Buffer.alloc(32, 1), code: "123456" });

function fixture() {
  const users = [{ id: "owner-1", name: "Demo owner", email: "ignored@nyu.edu" }];
  const auth = { credentials: new Map() };
  let loads = 0;
  const store = { load: async () => { loads += 1; return { users }; } };
  return { users, auth, store, loads: () => loads };
}

describe("Account repository fixture compatibility", () => {
  it("exports the account repository", () => assert.equal(typeof createAccounts, "function"));

  it("keeps the fixture credential reference and consumes verification once", async () => {
    const data = fixture();
    const accounts = createAccounts(data);
    const secrets = credentials();
    const created = await accounts.create(input(), secrets);
    assert.equal(accounts.persistent, false);
    assert.equal(created.credentials, secrets);
    assert.equal((await accounts.findByEmail(" STUDENT@NYU.EDU ")).credentials, secrets);
    assert.equal(await accounts.verify(input().email, "000000"), null);
    assert.equal((await accounts.verify(input().email, secrets.code)).user.emailVerified, true);
    assert.equal(await accounts.verify(input().email, "123456"), null);
    assert.equal(secrets.code, undefined);
    await assert.rejects(accounts.create(input(), credentials()), (error) => error.status === 409);
  });

  it("rechecks the fixture store and rejects changed credentials or identity", async () => {
    const data = fixture();
    const accounts = createAccounts(data);
    const snapshot = await accounts.create(input(), credentials());
    const before = data.loads();
    assert.equal(await accounts.isCurrent(snapshot), true);
    assert.equal(data.loads(), before + 1);
    data.auth.credentials.set(input().email, credentials());
    assert.equal(await accounts.isCurrent(snapshot), false);
    const current = await accounts.findByEmail(input().email);
    data.users.find((user) => user.id === input().id).id = "account-replacement";
    assert.equal(await accounts.isCurrent(current), false);
    assert.equal(await accounts.changePassword(current, credentials()), false);
  });

  it("changes the fixture password without a store lookup and preserves signup verification", async () => {
    const data = fixture();
    const accounts = createAccounts(data);
    const snapshot = await accounts.create(input(), credentials());
    const before = data.loads();
    const replacement = { salt: "b".repeat(32), hash: Buffer.alloc(32, 2) };
    assert.equal(await accounts.changePassword(snapshot, replacement), true);
    assert.equal(data.loads(), before);
    const updated = await accounts.findByEmail(input().email);
    assert.equal(updated.credentials.code, "123456");
    assert.equal(updated.user.emailVerified, false);
    assert.deepEqual(updated.credentials.hash, replacement.hash);
    assert.equal(await accounts.changePassword(snapshot, credentials()), false);
  });

  it("updates only registered profiles and returns safe directory and demo records", async () => {
    const data = fixture();
    const accounts = createAccounts(data);
    await accounts.create(input(), credentials());
    assert.equal((await accounts.findById("owner-1")).user.kind, "demo");
    assert.equal((await accounts.updateProfile(input().id, { displayName: "New name", campusArea: "Brooklyn" })).user.name, "New name");
    assert.equal(await accounts.updateProfile("owner-1", { displayName: "Forged" }), null);
    assert.deepEqual(await accounts.directory(), [{ id: "owner-1", name: "Demo owner" },
      { id: input().id, name: "New name" }]);
    assert.deepEqual(await accounts.demoUsers(), [{ id: "owner-1", name: "Demo owner", displayName: "Demo owner", campusArea: "", kind: "demo", emailVerified: false }]);
  });
});

function modelFixture() {
  const records = [];
  const calls = [];
  const matches = (record, filter) => Object.entries(filter).every(([key, value]) => record[key] === value);
  const clone = (record) => record && { ...record, ...(record.passwordHash ? { passwordHash: Buffer.from(record.passwordHash) } : {}) };
  const query = (value) => ({ select(fields) { calls.push({ select: fields }); return this; },
    async lean() { return Array.isArray(value) ? value.map(clone) : clone(value); } });
  const User = {
    findOne(filter) { calls.push({ findOne: filter }); return query(records.find((record) => matches(record, filter)) ?? null); },
    find(filter) { calls.push({ find: filter }); return query(records.filter((record) => matches(record, filter))); },
    async create(record) {
      calls.push({ create: record });
      if (records.some((existing) => existing.id === record.id || existing.email === record.email)) throw { code: 11000 };
      records.push(clone(record));
      return { toObject: () => clone(record) };
    },
    findOneAndUpdate(filter, update, options) {
      calls.push({ findOneAndUpdate: filter, update, options });
      const record = records.find((record) => matches(record, filter));
      if (record) {
        Object.assign(record, update.$set);
        for (const key of Object.keys(update.$unset ?? {})) delete record[key];
        for (const [key, value] of Object.entries(update.$inc ?? {})) record[key] += value;
      }
      return query(record ?? null);
    },
  };
  return { User, records, calls };
}

describe("Persisted account operations", () => {
  it("stores only the verification digest and maps private credentials to snapshots", async () => {
    const data = modelFixture();
    const accounts = createAccounts(data);
    const created = await accounts.create(input(), credentials());
    assert.equal(accounts.persistent, true);
    assert.equal(data.records[0].verificationDigest, createHash("sha256").update("123456").digest("hex"));
    assert.equal(JSON.stringify(data.records).includes("123456"), false);
    assert.equal(data.records[0].kind, "registered");
    assert.equal(data.records[0].authVersion, 0);
    assert.deepEqual(created.credentials.hash, credentials().hash);
    assert.equal(created.credentials.version, 0);
    assert.equal(created.credentials.code, undefined);
    assert.equal((await accounts.findByEmail(" STUDENT@NYU.EDU ")).user.id, input().id);
    assert.equal((await accounts.findById(input().id)).user.id, input().id);
    assert.ok(data.calls.some((call) => call.select?.includes("+passwordHash")));
    await assert.rejects(accounts.create(input(), credentials()), (error) => error.status === 409);
  });

  it("consumes verification atomically and preserves changed passwords", async () => {
    const data = modelFixture();
    const accounts = createAccounts(data);
    await accounts.create(input(), credentials());
    assert.equal(await accounts.verify(input().email, "000000"), null);
    const verified = await accounts.verify(input().email, "123456");
    assert.equal(verified.user.emailVerified, true);
    assert.equal(await accounts.verify(input().email, "123456"), null);
    const write = data.calls.find((call) => call.findOneAndUpdate?.verificationDigest);
    assert.equal(write.findOneAndUpdate.kind, "registered");
    assert.deepEqual(write.update.$unset, { verificationDigest: "" });
    assert.deepEqual(verified.credentials.hash, credentials().hash);
  });

  it("conditionally changes the password and rejects stale or replacement snapshots", async () => {
    const data = modelFixture();
    const accounts = createAccounts(data);
    const snapshot = await accounts.create(input(), credentials());
    assert.equal(await accounts.isCurrent(snapshot), true);
    assert.equal(await accounts.changePassword(snapshot, { salt: "b".repeat(32), hash: Buffer.alloc(32, 2) }), true);
    assert.equal(data.records[0].authVersion, 1);
    assert.equal(data.records[0].emailVerified, false);
    assert.ok(data.records[0].verificationDigest);
    assert.equal(await accounts.isCurrent(snapshot), false);
    assert.equal(await accounts.changePassword(snapshot, credentials()), false);
    const current = await accounts.findByEmail(input().email);
    data.records[0].id = "account-replacement";
    assert.equal(await accounts.isCurrent(current), false);
    assert.equal(await accounts.changePassword(current, credentials()), false);
    const write = data.calls.find((call) => call.update?.$inc);
    assert.deepEqual(write.findOneAndUpdate, { id: input().id, kind: "registered", email: input().email,
      authVersion: 0, salt: "a".repeat(32) });
  });

  it("reads demos by persisted kind and exposes only safe directory fields", async () => {
    const data = modelFixture();
    const accounts = createAccounts(data);
    await accounts.create(input(), credentials());
    data.records.push({ id: "odd-demo-id", kind: "demo", name: "Sample", displayName: "Sample", campusArea: "Library", emailVerified: false, authVersion: 2 });
    assert.deepEqual(await accounts.directory(), [{ id: input().id, name: "Test Student" }, { id: "odd-demo-id", name: "Sample" }]);
    assert.ok(data.calls.some((call) => call.select === "id name displayName"));
    assert.deepEqual(await accounts.demoUsers(), [{ id: "odd-demo-id", kind: "demo", name: "Sample", displayName: "Sample", campusArea: "Library", emailVerified: false }]);
    assert.equal(await accounts.updateProfile("odd-demo-id", { displayName: "Forged", campusArea: "Library" }), null);
    const profile = await accounts.updateProfile(input().id, { displayName: "Updated", campusArea: "Library" });
    assert.equal(profile.user.displayName, "Updated");
    assert.equal(profile.user.name, "Updated");
    assert.equal((await accounts.findById("missing")), null);
  });

  it("refuses an exhausted password revision rather than writing an unsafe version", async () => {
    const data = modelFixture();
    const accounts = createAccounts(data);
    await accounts.create(input(), credentials());
    data.records[0].authVersion = Number.MAX_SAFE_INTEGER;
    const snapshot = await accounts.findByEmail(input().email);
    assert.equal(await accounts.changePassword(snapshot, credentials()), false);
    assert.equal(data.records[0].authVersion, Number.MAX_SAFE_INTEGER);
  });
});
