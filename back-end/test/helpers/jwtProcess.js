import { createApp } from "../../app.js";
import { atlasDatabaseName, connectDatabase } from "../../database/connection.js";
import { userSchema } from "../../models/user.js";
import { createTokenService } from "../../services/tokens.js";
import { mockData } from "../fixtures.js";
import { startTestServer } from "./server.js";

// Tokens arrive through IPC and never appear in process arguments or output.
// Only the test parent's isolated collection and synthetic key are configured.
process.once("message", async ({ token, now }) => {
  let connection;
  let server;
  let result = { status: 0, id: null };
  try {
    const uri = process.env.TEST_MONGODB_URI;
    const collection = process.env.JWT_TEST_COLLECTION;
    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri)) ||
        !/^test202_[a-f0-9]{32}_users$/.test(collection ?? "") ||
        typeof token !== "string" || !Number.isSafeInteger(now)) throw new Error();
    connection = await connectDatabase({ uri });
    const User = connection.model("JwtProcess202", userSchema, collection);
    const data = mockData();
    const app = createApp({ database: { connection, models: { User } },
      tokens: createTokenService({ secret: process.env.JWT_SECRET, now: () => now }),
      store: { load: async () => data }, recovery: { deliver: async () => {} } });
    server = await startTestServer(app);
    const response = await fetch(`${server.baseUrl}/api/users/me`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const body = await response.json();
    result = { status: response.status, id: response.status === 200 ? body.user.id : null };
  } catch {
    result = { status: 0, id: null };
  } finally {
    try { await server?.close(); } catch { result = { status: 0, id: null }; }
    try { await connection?.close(); } catch { result = { status: 0, id: null }; }
    process.send?.(result, () => { process.disconnect?.(); });
  }
});
