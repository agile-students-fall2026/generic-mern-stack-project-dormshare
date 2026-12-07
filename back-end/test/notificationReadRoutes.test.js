import { afterEach, beforeEach, describe, it } from "mocha";
import { expect } from "chai";
import { createTestApp as createApp, fixtureToken } from "./helpers/app.js";
import { mockData } from "./fixtures.js";
import { startTestServer } from "./helpers/server.js";

// A fake NotificationRead model, so the database path runs with no connection.
function fakeModel(rows) {
  return {
    create: async (row) => {
      if (rows.some((item) => item.userId === row.userId && item.notificationId === row.notificationId)) {
        throw Object.assign(new Error("duplicate"), { code: 11000 });
      }
      rows.push(row);
    },
    find: (filter) => ({ select: () => ({ lean: async () => rows.filter((row) => row.userId === filter.userId) }) }),
    deleteOne: async (filter) => {
      const index = rows.findIndex((row) => row.userId === filter.userId && row.notificationId === filter.notificationId);
      if (index >= 0) rows.splice(index, 1);
    },
  };
}

describe("Notification read state in the routes (#217)", () => {
  let server;
  let token;
  const rows = [];

  beforeEach(async () => {
    rows.length = 0;
    const data = mockData();
    data.rentals.push({ ...data.rentals[0], id: 7, status: "requested", borrowerId: "student-2", ownerId: "owner-1" });
    const app = createApp({ store: { load: async () => data } });
    token = await fixtureToken(app, "owner-1");
    // Add the fake model after login so the account setup is untouched.
    app.locals.database = { ...app.locals.database, models: { ...app.locals.database?.models, NotificationRead: fakeModel(rows) } };
    server = await startTestServer(app);
  });

  afterEach(async () => { await server?.close(); });

  async function api(method, path, body) {
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  it("stores a marker when a notification is marked read and removes it when marked unread", async () => {
    const { body: list } = await api("GET", "/notifications");
    const target = list.find((item) => item.id === "rental-7-requested");
    expect(target.isRead).to.equal(false);

    const read = await api("PATCH", `/notifications/${target.id}`, { isRead: true });
    expect(read.status).to.equal(200);
    expect(read.body.isRead).to.equal(true);
    expect(rows.map((row) => [row.userId, row.notificationId])).to.deep.equal([["owner-1", "rental-7-requested"]]);
    expect((await api("GET", "/notifications")).body.find((item) => item.id === target.id).isRead).to.equal(true);

    await api("PATCH", `/notifications/${target.id}`, { isRead: true });
    expect(rows).to.have.length(1);

    const unread = await api("PATCH", `/notifications/${target.id}`, { isRead: false });
    expect(unread.body.isRead).to.equal(false);
    expect(rows).to.have.length(0);
  });

  it("marks only the currently visible notifications read with read-all", async () => {
    const { body: list } = await api("GET", "/notifications");
    const { status, body } = await api("POST", "/notifications/read-all");

    expect(status).to.equal(200);
    expect(body.every((item) => item.isRead)).to.equal(true);
    expect(rows.map((row) => row.notificationId).sort()).to.deep.equal(list.map((item) => item.id).sort());
  });

  it("rejects bad input and unknown notifications without writing", async () => {
    expect((await api("PATCH", "/notifications/rental-7-requested", { isRead: "yes" })).status).to.equal(400);
    expect((await api("PATCH", "/notifications/rental-999-requested", { isRead: true })).status).to.equal(404);
    expect(rows).to.have.length(0);
  });
});
