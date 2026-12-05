import assert from "node:assert/strict";
import mongoose from "mongoose";
import { describe, it } from "mocha";
import { userSchema } from "../models/user.js";
import { verificationLimitSchema } from "../models/verificationLimit.js";
import { createVerificationRepository } from "../services/verificationRepository.js";

describe("Real Mongoose verification query validation (#239)", () => {
  it("uses private User CAS conditions and binds consumption, attempts and limits to one session", async () => {
    const connection = mongoose.createConnection();
    try {
      const User = connection.model("VerificationQueryUser", userSchema);
      const VerificationLimit = connection.model("VerificationQueryLimit", verificationLimitSchema);
      class TestSession { constructor() { this.fixture = true; } }
      const session = new TestSession();
      const calls = [];
      const control = { scope: "control", keyDigest: "a".repeat(64), revision: 1, jobs: [], times: [] };
      VerificationLimit.collection.updateOne = async (_filter, update, options) => {
        calls.push({ type: "limit", update, session: options.session });
        return { acknowledged: true };
      };
      VerificationLimit.collection.findOneAndUpdate = async (_filter, _update, options) => {
        assert.equal(options.session, session);
        assert.notEqual(options.projection?.admissions, 0, "Private admissions must be loaded into the transaction");
        return control;
      };
      User.collection.findOneAndUpdate = async (filter, update, options) => {
        calls.push({ type: "user", filter, update, session: options.session });
        return { id: "account-test", kind: "registered", email: "student@nyu.edu", displayName: "Student", campusArea: "", emailVerified: true };
      };
      connection.transaction = async (work) => work(session);
      const repository = createVerificationRepository({ connection, models: { User, VerificationLimit } });
      const identity = { id: "account-test", email: "student@nyu.edu" };
      const revision = "a".repeat(8) + "-" + "a".repeat(4) + "-" + "a".repeat(4) + "-" + "a".repeat(4) + "-" + "a".repeat(12);
      const result = await repository.transact(async (tx) => {
        // Existing control documents predate the admissions field.
        assert.deepEqual(tx.control.admissions, []);
        tx.control.admissions.push(25000);
        assert.equal(await tx.prepareUser({ ...identity, revision, recentCodes: [] }), true);
        assert.equal(await tx.activateUser({ ...identity, revision, active: { digest: "b".repeat(64), expiresAt: new Date(2000), attempts: 0 } }), true);
        assert.equal(await tx.rejectCode({ ...identity, digest: "b".repeat(64), time: 1000 }), true);
        await tx.clearPending({ ...identity, revision });
        return tx.consumeUser({ ...identity, digest: "b".repeat(64), time: 1000 });
      });
      assert.deepEqual(Object.keys(result).sort(), ["campusArea", "displayName", "email", "emailVerified", "id"]);
      const writes = calls.filter((call) => call.type === "user");
      for (const call of writes) {
        assert.equal(call.session, session);
        assert.equal(call.filter.kind, "registered");
        assert.equal(call.filter.emailVerified, false);
        assert.equal(call.filter.authVersion, undefined);
        assert.equal(call.update.$set?.passwordHash, undefined);
      }
      assert.equal(writes[1].filter["verification.pendingRevision"], revision);
      for (const call of [writes[2], writes[4]]) {
        assert.equal(call.filter["verification.active.digest"], "b".repeat(64));
        assert.equal(call.filter["verification.active.expiresAt"].$gt.getTime(), 1000);
        assert.equal(call.filter["verification.active.attempts"].$lt, 5);
      }
      assert.equal(writes[2].update.$inc["verification.active.attempts"], 1);
      assert.equal(writes[4].update.$set.emailVerified, true);
      assert.deepEqual(writes[4].update.$unset, { verification: "", verificationDigest: "" });
      assert.equal(calls.filter((call) => call.type === "limit").at(-1).session, session);
      assert.deepEqual(calls.find((call) => call.type === "limit").update.$setOnInsert.admissions, []);
      assert.deepEqual(calls.filter((call) => call.type === "limit").at(-1).update.$set.admissions, [25000]);
      await assert.rejects(repository.transact((tx) => tx.activateUser({ ...identity, revision,
        active: { digest: "b".repeat(64), expiresAt: new Date(), attempts: 6 } })));
    } finally { await connection.close(); }
  });
});
