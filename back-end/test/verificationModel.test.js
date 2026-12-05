import assert from "node:assert/strict";
import mongoose from "mongoose";
import { describe, it } from "mocha";
import { createModels } from "../models/index.js";

describe("Private signup verification models (#239)", () => {
  it("keeps verification state private, rejects demo state and never expires a User", async () => {
    const connection = mongoose.createConnection();
    try {
      const { User, VerificationLimit } = createModels(connection);
      assert.equal(User.schema.path("verification")?.options.select, false);
      assert.ok(VerificationLimit);
      const verification = { active: { digest: "a".repeat(64), expiresAt: new Date(), attempts: 0 }, recentCodes: [] };
      const user = new User({ id: "account-test", kind: "registered", name: "Student", displayName: "Student",
        email: "student@nyu.edu", salt: "a".repeat(32), passwordHash: Buffer.alloc(32), verification });
      await user.validate();
      assert.equal(Object.hasOwn(user.toJSON(), "verification"), false);
      assert.equal(User.schema.indexes().some(([, options]) => options.expireAfterSeconds !== undefined), false);
      await assert.rejects(new User({ id: "demo-test", kind: "demo", name: "Demo", displayName: "Demo", verification }).validate());
      const limit = new VerificationLimit({ scope: "control", keyDigest: "b".repeat(64) });
      await limit.validate();
      assert.deepEqual(limit.toJSON(), {});
      assert.equal(limit.expiresAt, undefined);
      assert.deepEqual(limit.admissions, []);
      assert.equal(VerificationLimit.schema.path("admissions").options.select, false);
      assert.ok(VerificationLimit.schema.indexes().some(([keys, options]) => keys.scope === 1 && keys.keyDigest === 1 && options.unique));
      await assert.rejects(new VerificationLimit({ scope: "request-ip", keyDigest: "b".repeat(64), times: Array(21).fill(0), expiresAt: new Date() }).validate());
      for (const admissions of [Array(21).fill(1), [-1], [0.5], [Number.MAX_SAFE_INTEGER + 1]]) {
        await assert.rejects(new VerificationLimit({ scope: "control", keyDigest: "b".repeat(64), admissions }).validate());
      }
    } finally { await connection.close(); }
  });
});
