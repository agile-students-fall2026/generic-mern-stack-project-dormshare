import assert from "node:assert/strict";
import express from "express";
import { describe, it } from "mocha";
import { createAccountDirectory } from "../services/accountDirectory.js";
import { reportsRouter } from "../routes/reports.js";
import { errorHandler } from "../middleware/errorHandler.js";
import { mockData } from "./fixtures.js";
import { startTestServer } from "./helpers/server.js";

describe("Reports through the persisted-account directory (#201)", () => {
  it("keeps new reports in the cached store across requests and allocates distinct IDs", async () => {
    const data = mockData();
    assert.equal(Object.hasOwn(data, "reports"), false);
    const usersBefore = structuredClone(data.users);
    const directory = createAccountDirectory({ load: async () => data }, {
      directory: async () => [{ id: "owner-1", name: "Public sample" }],
    });
    const app = express();
    app.locals.mockDataStore = directory;
    app.use(express.json());
    // This route integration supplies its actor directly. App authentication is
    // covered separately; these checks exercise the shared store and real routes.
    app.use((request, _response, next) => { request.currentUserId = "owner-1"; next(); });
    app.use("/api/reports", reportsRouter);
    app.use(errorHandler);
    const server = await startTestServer(app);
    try {
      const create = () => fetch(`${server.baseUrl}/api/reports`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: "Other", description: "Synthetic report regression" }),
      });
      const firstResponse = await create();
      assert.equal(firstResponse.status, 201);
      const first = await firstResponse.json();
      const loaded = await fetch(`${server.baseUrl}/api/reports/${first.id}`);
      assert.equal(loaded.status, 200);
      assert.deepEqual(await loaded.json(), first);
      const secondResponse = await create();
      assert.equal(secondResponse.status, 201);
      const second = await secondResponse.json();
      assert.equal(first.id, "DS-101");
      assert.equal(second.id, "DS-102");
      assert.equal(data.reports.length, 2);
      assert.equal((await directory.load()).reports, data.reports);
      assert.deepEqual(data.users, usersBefore);
    } finally { await server.close(); }
  });

  it("retains an existing report array without replacing its records", async () => {
    const reports = [{ id: "DS-101", description: "Existing synthetic report" }];
    const data = { users: [], reports };
    const directory = createAccountDirectory({ load: async () => data }, { directory: async () => [] });
    assert.equal((await directory.load()).reports, reports);
    assert.equal((await directory.load()).reports, reports);
    assert.equal(data.reports, reports);
  });
});
