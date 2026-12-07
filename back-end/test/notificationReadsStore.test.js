import assert from "node:assert/strict";
import { describe, it } from "mocha";
import { notificationReadStore } from "../services/notificationReads.js";

const fixtureApp = () => ({ locals: { database: { models: {} } } });
const duplicate = () => Object.assign(new Error("duplicate"), { code: 11000 });

describe("Notification read store (#217)", () => {
  it("keeps markers in memory without the NotificationRead model", async () => {
    const store = notificationReadStore(fixtureApp());
    assert.equal(store.persistent, false);
    assert.deepEqual([...await store.readIds("student-2")], []);
    await store.markRead("student-2", ["rental-1-requested", "message-1-2", "rental-1-requested"]);
    assert.deepEqual([...await store.readIds("student-2")].sort(), ["message-1-2", "rental-1-requested"]);
    assert.deepEqual([...await store.readIds("student-3")], []);
    await store.markUnread("student-2", "message-1-2");
    await store.markUnread("student-2", "message-1-2");
    assert.deepEqual([...await store.readIds("student-2")], ["rental-1-requested"]);
  });

  it("shares one memory map between requests when the router passes it in", async () => {
    const memory = new Map();
    await notificationReadStore(fixtureApp(), memory).markRead("student-2", ["rental-1-requested"]);
    assert.deepEqual([...await notificationReadStore(fixtureApp(), memory).readIds("student-2")], ["rental-1-requested"]);
  });

  it("returns a copy so callers cannot change the stored markers", async () => {
    const store = notificationReadStore(fixtureApp());
    await store.markRead("student-2", ["a"]);
    (await store.readIds("student-2")).add("b");
    assert.deepEqual([...await store.readIds("student-2")], ["a"]);
  });

  it("stores markers in MongoDB and treats an existing marker as already read", async () => {
    const rows = [];
    const NotificationRead = {
      create: async (row) => {
        if (rows.some((item) => item.userId === row.userId && item.notificationId === row.notificationId)) throw duplicate();
        rows.push(row);
      },
      find: (filter) => ({ select: () => ({ lean: async () => rows.filter((row) => row.userId === filter.userId) }) }),
      deleteOne: async (filter) => {
        const index = rows.findIndex((row) => row.userId === filter.userId && row.notificationId === filter.notificationId);
        if (index >= 0) rows.splice(index, 1);
      },
    };
    const store = notificationReadStore({ locals: { database: { models: { NotificationRead } } } });

    assert.equal(store.persistent, true);
    await store.markRead("student-2", ["rental-1-requested", "message-1-2"]);
    await store.markRead("student-2", ["rental-1-requested"]);
    assert.equal(rows.length, 2, "marking twice keeps one row");
    assert.deepEqual([...await store.readIds("student-2")].sort(), ["message-1-2", "rental-1-requested"]);
    assert.deepEqual([...await store.readIds("student-3")], []);
    await store.markUnread("student-2", "message-1-2");
    assert.deepEqual([...await store.readIds("student-2")], ["rental-1-requested"]);
  });

  it("rethrows database errors other than a duplicate marker", async () => {
    const NotificationRead = { create: async () => { throw Object.assign(new Error("down"), { code: 50 }); } };
    const store = notificationReadStore({ locals: { database: { models: { NotificationRead } } } });
    await assert.rejects(store.markRead("student-2", ["rental-1-requested"]), { message: "down" });
  });
});
