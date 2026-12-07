import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "mocha";
import { createAccounts } from "../services/accounts.js";
import { createTestApp, fixtureToken } from "./helpers/app.js";
import { mockData } from "./fixtures.js";
import { startTestServer } from "./helpers/server.js";

describe("Public display names", () => {
  it("prefers chosen names for registered and demo directory entries with safe fallbacks", async () => {
    const users = [
      { id: "account-one", kind: "registered", displayName: "  Chosen name  ", name: "Legacy name", email: "private@nyu.edu", salt: "private salt" },
      { id: "demo-one", displayName: "Demo choice", name: "Old demo name" },
      { id: "legacy", displayName: "  ", name: " Legacy name " },
      { id: "missing", displayName: 12, name: null, email: "never-a-name@nyu.edu" },
    ];
    const accounts = createAccounts({ store: { load: async () => ({ users }) } });
    assert.deepEqual(await accounts.directory(), [
      { id: "account-one", name: "Chosen name" }, { id: "demo-one", name: "Demo choice" },
      { id: "legacy", name: "Legacy name" }, { id: "missing", name: "DormShare student" },
    ]);
    assert.deepEqual(await accounts.directory(["demo-one"]), [{ id: "demo-one", name: "Demo choice" }]);
  });

  let app, server, data, ownerToken, borrowerToken;
  const privateValues = ["owner-private@nyu.edu", "borrower-private@nyu.edu", "private salt", "private hash", "private verification", "private recovery"];
  beforeEach(async () => {
    data = mockData();
    for (const [index, user] of data.users.entries()) Object.assign(user, {
      kind: "registered", name: `Legacy ${index}`, displayName: index ? "Chosen Borrower" : "Chosen Owner",
      email: privateValues[index], salt: privateValues[2], passwordHash: privateValues[3],
      verificationDigest: privateValues[4], recoveryFence: privateValues[5], authVersion: 0, emailVerified: true,
    });
    app = createTestApp({ store: { load: async () => data }, demoLogin: true });
    ownerToken = await fixtureToken(app, "owner-1");
    borrowerToken = await fixtureToken(app, "student-2");
    server = await startTestServer(app);
  });
  afterEach(async () => { await server?.close(); });
  async function api(path, token, body) {
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method: body ? "PUT" : "GET",
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  function privateFieldsStayHidden(value) {
    const json = JSON.stringify(value);
    for (const secret of privateValues) assert.equal(json.includes(secret), false, secret);
    for (const field of ["email", "salt", "passwordHash", "authVersion", "verificationDigest", "recoveryFence", "token"]) {
      assert.equal(json.includes(`"${field}":`), false, field);
    }
  }
  it("shows chosen bootstrap names and preserves signed-out visibility", async () => {
    const signedIn = await api("/mock-data", borrowerToken);
    assert.deepEqual(signedIn.users, [{ id: "owner-1", name: "Chosen Owner" }, { id: "student-2", name: "Chosen Borrower" }]);
    const signedOut = await api("/mock-data");
    assert.deepEqual(signedOut.users, [{ id: "owner-1", name: "Chosen Owner" }]);
    privateFieldsStayHidden(signedIn);
    privateFieldsStayHidden(signedOut);
  });
  it("shows chosen profile and reviewer names without account details", async () => {
    const result = await api("/users/owner-1/reputation");
    assert.deepEqual(result.user, { id: "owner-1", name: "Chosen Owner" });
    assert.equal(result.reviews[0].reviewerName, "Chosen Borrower");
    privateFieldsStayHidden(result);
  });
  it("shows and searches chosen borrower names on the owner dashboard", async () => {
    const result = await api("/owner/dashboard?search=Chosen%20Borrower", ownerToken);
    assert.equal(result.rentals.length, 1);
    assert.equal(result.rentals[0].borrowerName, "Chosen Borrower");
    privateFieldsStayHidden(result);
  });
  it("uses chosen names in notifications", async () => {
    const result = await api("/notifications", ownerToken);
    assert.ok(result.some(item => item.message.includes("Chosen Borrower")));
    privateFieldsStayHidden(result);
  });
  it("uses an edited name on the next public request", async () => {
    const profile = await api("/users/me", borrowerToken, { displayName: "Edited Borrower", campusArea: "Library" });
    assert.equal(profile.user.email, privateValues[1], "the authenticated self-profile retains its email");
    assert.equal((await api("/users/owner-1/reputation")).reviews[0].reviewerName, "Edited Borrower");
    assert.equal((await api("/owner/dashboard", ownerToken)).rentals[0].borrowerName, "Edited Borrower");
  });
  it("uses a demo student's chosen name for demo labels and profile", async () => {
    Object.assign(data.users[1], { kind: "demo", emailVerified: false });
    const choices = await api("/auth/demo-users");
    assert.equal(choices[0].displayName, "Chosen Borrower");
    assert.equal((await api("/users/me", borrowerToken)).user.displayName, "Chosen Borrower");
  });
});
