import assert from "node:assert/strict";
import { describe, it } from "mocha";

async function setup(overrides = {}) {
  const module = await import("../services/recoveryRepository.js").catch(() => ({}));
  assert.equal(typeof module.createRecoveryRepository, "function", "Recovery repository must exist");
  const calls = [];
  const session = { fixture: true };
  const control = { scope: "control", keyDigest: "a".repeat(64), revision: 1, admissions: [], jobs: [] };
  const query = (result, name, args) => {
    const options = { name, args };
    calls.push(options);
    const chain = {
      select(value) { options.select = value; return chain; },
      session(value) { options.session = value; return chain; },
      async lean() { return result; },
      then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
      catch(reject) { return Promise.resolve(result).catch(reject); },
    };
    return chain;
  };
  const RecoveryLimit = {
    updateOne: (...args) => query({}, "limit.updateOne", args),
    findOneAndUpdate: (...args) => query(structuredClone(control), "limit.findOneAndUpdate", args),
    findOne: (...args) => query(null, "limit.findOne", args),
    replaceOne: (...args) => query({}, "limit.replaceOne", args),
    deleteMany: (...args) => query({}, "limit.deleteMany", args),
    countDocuments: (...args) => query(0, "limit.countDocuments", args),
  };
  const RecoveryState = {
    findOne: (...args) => query(null, "state.findOne", args),
    replaceOne: (...args) => query({}, "state.replaceOne", args),
    deleteOne: (...args) => query({}, "state.deleteOne", args),
  };
  const accounts = {
    async guardCredentials(...args) { calls.push({ name: "guard", args }); return true; },
    async changePassword(...args) { calls.push({ name: "password", args }); return true; },
  };
  const connection = { async transaction(work) { return work(session); } };
  return { calls, session, RecoveryLimit, repository: module.createRecoveryRepository({
    connection, RecoveryLimit, RecoveryState, accounts, ...overrides,
  }) };
}

describe("Recovery transaction repository (#204)", () => {
  it("serializes through the permanent control row and commits public error outcomes", async () => {
    const { repository, calls, session } = await setup();
    const outcome = await repository.transact(async (tx) => {
      assert.equal(tx.control.scope, "control");
      tx.control.admissions.push(25000);
      return { error: { status: 429 } };
    });
    assert.equal(outcome.error.status, 429);
    const lock = calls.find((call) => call.name === "limit.findOneAndUpdate");
    assert.equal(lock.args[0].scope, "control");
    assert.equal(lock.args[1].$inc.revision, 1);
    assert.equal(lock.args[2].session, session);
    const saved = calls.filter((call) => call.name === "limit.updateOne").at(-1);
    assert.deepEqual(saved.args[1].$set.admissions, [25000]);
    assert.equal(saved.args[2].session, session);
  });

  it("keeps state, limit cleanup and credential writes in the same caller session", async () => {
    const { repository, calls, session } = await setup();
    const snapshot = { identity: { id: "account-test" } };
    await repository.transact(async (tx) => {
      await tx.getLimit("request-ip", "b".repeat(64));
      await tx.putLimit({ scope: "request-ip", keyDigest: "b".repeat(64), times: [1000], expiresAt: new Date(2000) });
      assert.equal(await tx.countLimits("request-ip", 1000), 0);
      await tx.getState("account-test");
      await tx.getGrant("c".repeat(64));
      await tx.putState({ userId: "account-test", expiresAt: new Date(2000) });
      await tx.deleteState("account-test");
      assert.equal(await tx.guardCredentials(snapshot), true);
      assert.equal(await tx.changePassword(snapshot, { salt: "synthetic" }), true);
    });
    for (const call of calls.filter((call) => ["limit.findOne", "state.findOne", "limit.countDocuments"].includes(call.name))) {
      assert.equal(call.session, session);
    }
    for (const call of calls.filter((call) => ["limit.replaceOne", "state.replaceOne", "state.deleteOne", "limit.deleteMany"].includes(call.name))) {
      assert.equal(call.args.at(-1).session, session);
    }
    for (const name of ["guard", "password"]) assert.equal(calls.find((call) => call.name === name).args.at(-1).session, session);
    const cleanup = calls.find((call) => call.name === "limit.deleteMany");
    assert.equal(cleanup.args[0].scope, "request-ip");
    assert.equal(cleanup.args[0].expiresAt.$lte.getTime(), 1000);
  });

  it("propagates transaction failures without writing a successful control outcome", async () => {
    const { repository, calls } = await setup();
    await assert.rejects(repository.transact(async () => { throw new Error("Synthetic rollback"); }), /Synthetic rollback/);
    assert.equal(calls.filter((call) => call.name === "limit.updateOne").length, 1);
  });

  it("tolerates concurrent control initialization but retries other initialization failures", async () => {
    let calls = 0;
    const base = await setup();
    base.RecoveryLimit.updateOne = async () => { if (++calls === 1) throw { code: 11000 }; return {}; };
    await base.repository.transact(async () => "ready");
    assert.equal(calls, 2);
  });
});
