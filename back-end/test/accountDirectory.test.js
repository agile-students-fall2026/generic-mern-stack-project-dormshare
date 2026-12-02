import assert from "node:assert/strict";
import { describe, it } from "mocha";
import { createAccountDirectory } from "../services/accountDirectory.js";
import { createTestApp as createApp } from "./helpers/app.js";

describe("Temporary persisted user directory (#201)", () => {
  it("overlays safe users without copying feature arrays or mutating the cached directory", async () => {
    const data = { users: [{ id: "owner-1", name: "Sample" }], listings: [], rentals: [], conversations: [] };
    let directory = [{ id: "account-test", name: "DormShare student" }];
    const store = createAccountDirectory({ load: async () => data }, { directory: async () => directory });
    const loaded = await store.load();
    for (const key of ["listings", "rentals", "conversations"]) assert.equal(loaded[key], data[key]);
    assert.deepEqual(loaded.users, [...data.users, ...directory]);
    assert.deepEqual(data.users, [{ id: "owner-1", name: "Sample" }]);
    directory = [{ id: "owner-1", name: "Persisted sample" }];
    assert.deepEqual((await store.load()).users, directory);
    assert.equal(data.users[0].name, "Sample");
  });

  it("propagates directory read failures instead of presenting stale mock users as persisted identities", async () => {
    const failure = new Error("synthetic database failure");
    const store = createAccountDirectory({ load: async () => ({ users: [] }) }, {
      directory: async () => { throw failure; },
    });
    await assert.rejects(store.load(), (error) => error === failure);
  });

  it("refuses an incomplete database registry rather than using fixture credentials", () => {
    assert.throws(() => createApp({ database: { models: {} } }), /shared User model/);
  });
});
