import assert from "node:assert/strict";
import mongoose from "mongoose";
import { describe, it } from "mocha";
import { createModels } from "../models/index.js";

describe("Private User model (#201)", () => {
  it("registers a connection-scoped User with stable public IDs and private fields", async () => {
    const connection = mongoose.createConnection();
    try {
      const { User } = createModels(connection);
      assert.ok(User, "User must be registered");
      const registered = new User({ id: "account-test", kind: "registered", name: "Student", displayName: "Student",
        campusArea: "", email: " STUDENT@NYU.EDU ", emailVerified: false,
        salt: "a".repeat(32), passwordHash: Buffer.alloc(32, 1), verificationDigest: "b".repeat(64) });
      await registered.validate();
      assert.equal(registered.email, "student@nyu.edu");
      assert.equal(registered.id, "account-test");
      assert.equal(registered.authVersion, 0);
      for (const field of ["salt", "passwordHash", "verificationDigest"]) {
        assert.equal(User.schema.path(field).options.select, false);
        assert.equal(Object.hasOwn(registered.toJSON(), field), false);
      }
      assert.equal(Object.hasOwn(registered.toJSON(), "_id"), false);
      assert.equal(createModels(connection).User, User);
      assert.ok(User.schema.indexes().some(([keys, options]) => keys.id === 1 && options.unique));
      assert.ok(User.schema.indexes().some(([keys, options]) => keys.email === 1 && options.unique &&
        options.partialFilterExpression?.email?.$type === "string"));
    } finally { await connection.close(); }
  });

  it("accepts password-free demos but rejects demo secrets and incomplete credentials", async () => {
    const connection = mongoose.createConnection();
    try {
      const { User } = createModels(connection);
      assert.ok(User, "User must be registered");
      const demo = { id: "owner-1", kind: "demo", name: "Owner", displayName: "Owner", campusArea: "", emailVerified: false };
      await new User(demo).validate();
      for (const changes of [{ email: "sample@nyu.edu" }, { salt: "a".repeat(32) },
        { passwordHash: Buffer.alloc(32) }, { verificationDigest: "b".repeat(64) }, { emailVerified: true },
        { authVersion: -1 }, { authVersion: 1.5 }, { kind: "registered" }]) {
        await assert.rejects(new User({ ...demo, ...changes }).validate());
      }
    } finally { await connection.close(); }
  });

  it("accepts general email addresses and rejects malformed addresses without changing legacy users", async () => {
    const connection = mongoose.createConnection();
    try {
      const { User } = createModels(connection);
      const account = { id: "account-general-email", kind: "registered", name: "Portfolio visitor",
        displayName: "Portfolio visitor", salt: "a".repeat(32), passwordHash: Buffer.alloc(32) };
      for (const email of ["student@nyu.edu", " STUDENT+PORTFOLIO@EXAMPLE.COM ", "person@sub.example.org"]) {
        const user = new User({ ...account, email });
        await user.validate();
        assert.equal(user.email, email.trim().toLowerCase());
        assert.equal(user.emailVerified, false);
      }
      for (const email of ["student", "student@@example.com", "student@example", "student@example..com"]) {
        await assert.rejects(new User({ ...account, email }).validate());
      }
    } finally { await connection.close(); }
  });
});
