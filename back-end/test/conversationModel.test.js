import assert from "node:assert/strict";
import mongoose from "mongoose";
import { after, before, describe, it } from "mocha";
import { createModels } from "../models/index.js";
import { participantKey } from "../models/conversation.js";

describe("Conversation and Message models (#210)", () => {
  let connection;
  let Conversation;
  let Message;

  before(() => {
    connection = mongoose.createConnection();
    ({ Conversation, Message } = createModels(connection));
  });

  after(async () => { await connection.close(); });

  const invalid = async (document, path) => {
    const error = await document.validate().then(() => null, (caught) => caught);
    assert.ok(error?.errors?.[path], `expected ${path} to be invalid`);
  };

  describe("Conversation", () => {
    it("is registered once, with the contract's indexes", () => {
      assert.equal(createModels(connection).Conversation, Conversation);
      const indexes = Conversation.schema.indexes();
      assert.ok(indexes.some(([keys, options]) => keys.id === 1 && options.unique));
      assert.ok(indexes.some(([keys, options]) => keys.listingId === 1 && keys.participantKey === 1 && options.unique));
      assert.ok(indexes.some(([keys]) => keys.participantIds === 1 && keys.updatedAt === -1));
    });

    it("sets the same private participant key whichever student starts the chat", async () => {
      const first = new Conversation({ id: 1, listingId: 2, participantIds: ["student-2", "owner-1"] });
      const second = new Conversation({ id: 2, listingId: 2, participantIds: ["owner-1", "student-2"] });
      await first.validate();
      await second.validate();
      assert.equal(first.participantKey, participantKey(["owner-1", "student-2"]));
      assert.equal(first.participantKey, second.participantKey);
      assert.deepEqual(first.toJSON(), { id: 1, listingId: 2, participantIds: ["student-2", "owner-1"] });
    });

    it("accepts a direct chat with null listingId using the existing pair index", async () => {
      const direct = new Conversation({ id: 7, participantIds: ["owner-1", "student-2"] });
      await direct.validate();
      assert.equal(direct.listingId, null);
    });

    it("needs exactly two different students and positive integer IDs", async () => {
      await invalid(new Conversation({ id: 1, listingId: 2, participantIds: ["owner-1"] }), "participantIds");
      await invalid(new Conversation({ id: 1, listingId: 2, participantIds: ["owner-1", "owner-1"] }), "participantIds");
      await invalid(new Conversation({ id: 1, listingId: 2, participantIds: ["a", "b", "c"] }), "participantIds");
      await invalid(new Conversation({ id: 0, listingId: 2, participantIds: ["a", "b"] }), "id");
      await invalid(new Conversation({ id: 1, listingId: 1.5, participantIds: ["a", "b"] }), "listingId");
    });
  });

  describe("Message", () => {
    const sentAt = "2026-12-04T10:00:00.000Z";
    const text = { id: 1, conversationId: 1, senderId: "owner-1", type: "text", text: "Hi", sentAt };
    const offer = {
      id: 2, conversationId: 1, senderId: "owner-1", type: "offer",
      totalPrice: 12.5, startDate: "2099-01-10", endDate: "2099-01-12", status: "pending", sentAt,
    };

    it("is registered once, indexed by conversation and message ID", () => {
      assert.equal(createModels(connection).Message, Message);
      const indexes = Message.schema.indexes();
      assert.ok(indexes.some(([keys, options]) => keys.id === 1 && options.unique));
      assert.ok(indexes.some(([keys]) => keys.conversationId === 1 && keys.id === 1));
    });

    it("accepts text messages and offers in the existing API shape", async () => {
      const message = new Message(text);
      await message.validate();
      assert.deepEqual(message.toJSON(), { id: 1, senderId: "owner-1", type: "text", text: "Hi", sentAt });
      const stored = new Message({ ...offer, status: "accepted", bookingId: 7 });
      await stored.validate();
      assert.equal(Object.hasOwn(stored.toJSON(), "conversationId"), false);
    });

    it("stores a typed reference without client-supplied presentation fields", async () => {
      const stored = new Message({ ...text, reference: { type: "quick", id: 7 } });
      await stored.validate();
      assert.deepEqual(stored.toJSON().reference, { type: "quick", id: 7 });
      await invalid(new Message({ ...text, reference: { type: "private", id: 1 } }), "reference.type");
      await invalid(new Message({ ...text, reference: { type: "item", id: -1 } }), "reference.id");
      await invalid(new Message({ ...text, reference: { type: "item", id: 1, title: "Forged" } }), "reference");
    });

    it("rejects missing or mixed fields", async () => {
      await invalid(new Message({ ...text, text: undefined }), "text");
      await invalid(new Message({ ...text, totalPrice: 3 }), "totalPrice");
      await invalid(new Message({ ...offer, text: "Hi" }), "text");
      await invalid(new Message({ ...offer, status: undefined }), "status");
      await invalid(new Message({ ...offer, status: "maybe" }), "status");
      await invalid(new Message({ ...text, type: "image" }), "type");
    });

    it("rejects invalid prices, dates and times", async () => {
      await invalid(new Message({ ...offer, totalPrice: -1 }), "totalPrice");
      await invalid(new Message({ ...offer, totalPrice: Infinity }), "totalPrice");
      await invalid(new Message({ ...offer, startDate: "2099-02-30" }), "startDate");
      await invalid(new Message({ ...offer, endDate: "2099-01-10" }), "endDate");
      await invalid(new Message({ ...text, sentAt: "yesterday" }), "sentAt");
      await invalid(new Message({ ...text, sentAt: "2026-12-04" }), "sentAt");
      await invalid(new Message({ ...text, sentAt: "2026-13-04T10:00:00Z" }), "sentAt");
      await new Message({ ...text, sentAt: "2026-11-01T09:00:00Z" }).validate();
    });
  });
});
