import assert from "node:assert/strict";
import mongoose from "mongoose";
import { describe, it } from "mocha";
import { userSchema } from "../models/user.js";
import { demoFixtures } from "../seed/fixtures.js";
import { prepareFixtures, SeedError } from "../seed/prepare.js";

describe("Account contribution to shared seeds (#199)", () => {
  it("validates every committed demo identity against the real private User schema", async () => {
    const connection = mongoose.createConnection();
    try {
      const User = connection.model("AccountSeedContract", userSchema);
      const fixtures = demoFixtures();
      prepareFixtures(fixtures);
      for (const record of fixtures.users) {
        const document = new User(record, undefined, { strict: "throw" });
        await document.validate();
        assert.equal(document.id, record.id);
        assert.equal(document.kind, "demo");
        assert.equal(document.emailVerified, false);
        const stored = document.toObject({ transform: false });
        for (const field of ["email", "salt", "passwordHash", "verificationDigest", "recoveryFence"]) {
          assert.equal(stored[field], undefined, `Demo fixture must omit ${field}`);
        }
      }
    } finally { await connection.close(); }
  });

  it("rejects account secrets and private recovery collections before seed application", () => {
    for (const field of ["email", "salt", "passwordHash", "verificationDigest", "recoveryFence", "resetToken", "recoveryCode"]) {
      const fixtures = demoFixtures();
      fixtures.users[0][field] = "synthetic-private-value";
      assert.throws(() => prepareFixtures(fixtures), SeedError, field);
    }
    for (const field of ["recoveryStates", "recoveryLimits"]) {
      const fixtures = demoFixtures();
      fixtures[field] = [];
      assert.throws(() => prepareFixtures(fixtures), SeedError, field);
    }
    const fixtures = demoFixtures();
    fixtures.users[0].kind = "registered";
    assert.throws(() => prepareFixtures(fixtures), SeedError);
  });
});
