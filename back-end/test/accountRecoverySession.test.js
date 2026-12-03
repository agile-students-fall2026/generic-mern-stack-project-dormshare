import assert from "node:assert/strict";
import { describe, it } from "mocha";
import { createAccounts } from "../services/accounts.js";

function setup() {
  const calls = [];
  const user = { id: "account-session", kind: "registered", email: "session@nyu.edu", authVersion: 3,
    salt: "a".repeat(32), passwordHash: Buffer.alloc(32) };
  const query = (method, args) => {
    const call = { method, args };
    calls.push(call);
    const value = { select() { return value; }, session(session) { call.session = session; return value; },
      setOptions(options) { call.options = options; return value; }, async lean() { return user; } };
    return value;
  };
  const User = { findOne: (...args) => query("findOne", args), findOneAndUpdate: (...args) => query("findOneAndUpdate", args) };
  return { calls, accounts: createAccounts({ User }) };
}

describe("Recovery caller sessions on accounts (#204)", () => {
  it("passes cancellation to the native account lookup", async () => {
    const { accounts, calls } = setup();
    const { signal } = new AbortController();
    await accounts.findByEmail("session@nyu.edu", { signal });
    assert.equal(calls[0].options?.signal, signal);
  });
  it("binds private reads and conditional password writes to the caller transaction", async () => {
    const { calls, accounts } = setup();
    const session = { synthetic: true };
    const snapshot = await accounts.findByEmail("session@nyu.edu", { session });
    await accounts.findById(snapshot.user.id, { session });
    await accounts.isCurrent(snapshot, { session });
    assert.equal(await accounts.changePassword(snapshot, { salt: "b".repeat(32), hash: Buffer.alloc(32, 1) }, { session }), true);
    assert.ok(calls.every((call) => call.session === session));
    const write = calls.at(-1);
    assert.equal(write.args[0].authVersion, 3);
    assert.equal(write.args[0].salt, "a".repeat(32));
    assert.equal(write.args[1].$inc.authVersion, 1);
  });

  it("guards credential generation with a private write without changing verification or token version", async () => {
    const { calls, accounts } = setup();
    const session = { synthetic: true };
    const snapshot = await accounts.findByEmail("session@nyu.edu");
    assert.equal(typeof accounts.guardCredentials, "function");
    assert.equal(await accounts.guardCredentials(snapshot, { session }), true);
    const write = calls.at(-1);
    assert.equal(write.session, session);
    assert.equal(write.args[0].authVersion, 3);
    assert.equal(write.args[0].email, "session@nyu.edu");
    assert.deepEqual(Object.keys(write.args[1]), ["$set"]);
    assert.deepEqual(Object.keys(write.args[1].$set), ["recoveryFence"]);
    assert.match(write.args[1].$set.recoveryFence, /^[a-f0-9-]{36}$/);
  });
});
