import assert from "node:assert/strict";
import mongoose from "mongoose";
import { describe, it } from "mocha";
import { userSchema } from "../models/user.js";
import { createAccounts } from "../services/accounts.js";

describe("Real Mongoose account query validation (#201)", () => {
  it("accepts a 32-byte password hash during conditional query updates", async () => {
    const connection = mongoose.createConnection();
    try {
      const User = connection.model("QueryAccount201", userSchema);
      let writes = 0;
      User.collection.findOneAndUpdate = async (filter, update) => {
        writes += 1;
        assert.equal(filter.authVersion, 0);
        assert.equal(update.$set.passwordHash.length(), 32);
        return { id: "account-test" };
      };
      const accounts = createAccounts({ User });
      const snapshot = { identity: { id: "account-test", email: "test@nyu.edu" },
        credentials: { version: 0, salt: "a".repeat(32) } };
      assert.equal(await accounts.changePassword(snapshot, { salt: "b".repeat(32), hash: Buffer.alloc(32, 2) }), true);
      assert.equal(writes, 1);
      await assert.rejects(accounts.changePassword(snapshot, { salt: "b".repeat(32), hash: Buffer.alloc(31, 2) }));
      assert.equal(writes, 1);
    } finally { await connection.close(); }
  });
});
