import { atlasDatabaseName, connectDatabase } from "../../database/connection.js";
import { userSchema } from "../../models/user.js";
import { createTestApp as createApp } from "./app.js";
import { mockData } from "../fixtures.js";
import { startTestServer } from "./server.js";

// This child process receives only an isolated collection and expected public
// profile through its test parent. It never loads private environment files.
process.once("message", async ({ id, displayName }) => {
  let connection;
  let server;
  let ok = false;
  try {
    const uri = process.env.TEST_MONGODB_URI;
    const collection = process.env.ACCOUNT_TEST_COLLECTION;
    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri)) ||
        !/^test201_[a-f0-9]{32}_users$/.test(collection ?? "")) throw new Error();
    connection = await connectDatabase({ uri });
    const User = connection.model("AccountProcess201", userSchema, collection);
    const data = mockData();
    const app = createApp({ database: { connection, models: { User } }, store: { load: async () => data } });
    server = await startTestServer(app);
    const login = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "process201@nyu.edu", password: "Synthetic persistence password 201" }),
    });
    if (login.status !== 200) throw new Error();
    const session = await login.json();
    const response = await fetch(`${server.baseUrl}/api/users/me`, {
      headers: { authorization: `Bearer ${session.token}` },
    });
    const body = await response.json();
    ok = response.status === 200 && body.user.id === id && body.user.displayName === displayName &&
      body.user.campusArea === "Brooklyn" && body.user.emailVerified === true &&
      !["salt", "passwordHash", "verificationDigest", "_id"].some((key) => Object.hasOwn(body.user, key));
  } catch {
    ok = false;
  } finally {
    try { await server?.close(); } catch { ok = false; }
    try { await connection?.close(); } catch { ok = false; }
    process.send?.({ ok }, () => { process.disconnect?.(); });
  }
});
