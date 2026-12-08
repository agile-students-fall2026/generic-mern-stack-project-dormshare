import assert from "node:assert/strict";
import mongoose from "mongoose";
import { afterEach, beforeEach, describe, it } from "mocha";
import { HttpError } from "../errors.js";
import { messageSchema } from "../models/conversation.js";

describe("Reference document rollback with real Mongoose and driver sessions (#253)", () => {
  let connection, client, Message, pending, committed, counts;
  beforeEach(() => {
    connection = mongoose.createConnection();
    Message = connection.model("ReferenceTransaction", messageSchema.clone(), "synthetic_messages");
    // No server is used: only collection IO is synthetic. Actual ClientSession
    // instances are important because Mongoose clones plain session-shaped objects,
    // which would bypass the real subdocument transaction tracking/reset path.
    client = new mongoose.mongo.MongoClient("mongodb://transaction-test.invalid");
    client.connect = async () => { throw new Error("This regression must never connect to a database."); };
    pending = [];
    committed = [];
    counts = { abort: 0, commit: 0 };
    Message.collection.insertOne = async (document) => {
      pending.push(document);
      return { acknowledged: true, insertedId: document._id };
    };
    connection.startSession = async () => {
      const session = client.startSession();
      const abort = session.abortTransaction.bind(session);
      const commit = session.commitTransaction.bind(session);
      session.abortTransaction = async () => {
        counts.abort += 1;
        await abort();
        pending = [];
      };
      session.commitTransaction = async () => {
        counts.commit += 1;
        await commit();
        committed.push(...pending);
        pending = [];
      };
      // Real withTransaction() and Connection.transaction() remain untouched:
      // driver retry/error labels and Mongoose's document reset both execute.
      return session;
    };
  });
  afterEach(async () => { await connection.close(); await client.close(); });

  const text = () => ({
    id: 1, conversationId: 1, senderId: "owner-1", type: "text", text: "Synthetic reply",
    sentAt: "2026-12-08T01:00:00Z", reference: { type: "item", id: 1 },
  });

  it("preserves the intended 409 and resets both referenced text and offer documents on abort", async () => {
    const closed = new HttpError(409, "This request is closed.");
    const saved = [];
    await assert.rejects(connection.transaction(async (session) => {
      saved.push(...await Message.create([text()], { session }));
      saved.push(...await Message.create([{
        ...text(), id: 2, type: "offer", text: undefined, totalPrice: 4,
        startDate: "2099-02-01", endDate: "2099-02-03", status: "pending",
      }], { session }));
      throw closed;
    }), (error) => error === closed && error.status === 409);
    assert.deepEqual(committed, []);
    assert.deepEqual(pending, []);
    assert.equal(counts.abort, 1);
    assert.equal(counts.commit, 0);
    assert.ok(saved.every((document) => document.isNew));
  });

  it("preserves a transient error so the real driver retries and commits only the successful attempt", async () => {
    let attempts = 0;
    const result = await connection.transaction(async (session) => {
      attempts += 1;
      const [message] = await Message.create([text()], { session });
      if (attempts === 1) {
        const conflict = new mongoose.mongo.MongoServerError({ message: "Synthetic write conflict", code: 112 });
        conflict.addErrorLabel("TransientTransactionError");
        throw conflict;
      }
      return message.id;
    });
    assert.equal(result, 1);
    assert.equal(attempts, 2);
    assert.deepEqual(counts, { abort: 1, commit: 1 });
    assert.equal(committed.length, 1);
    assert.deepEqual(committed[0].reference, { type: "item", id: 1 });
    assert.deepEqual(pending, []);
  });
});
