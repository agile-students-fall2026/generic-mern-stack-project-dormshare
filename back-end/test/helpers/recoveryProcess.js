import { createApp } from "../../app.js";
import { atlasDatabaseName, connectDatabase } from "../../database/connection.js";
import { userSchema } from "../../models/user.js";
import { recoveryStateSchema, recoveryLimitSchema } from "../../models/recovery.js";
import { createTokenService } from "../../services/tokens.js";
import { mockData } from "../fixtures.js";

// Codes and proofs travel only through IPC. This process returns outcomes only.
process.once("message", async ({ mode, email, code, resetToken, password, now }) => {
  let connection;
  let app;
  let result = { ok: false };
  try {
    const uri = process.env.TEST_MONGODB_URI;
    const users = process.env.RECOVERY_TEST_USERS;
    const states = process.env.RECOVERY_TEST_STATES;
    const limits = process.env.RECOVERY_TEST_LIMITS;
    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri)) ||
        !/^test204_[a-f0-9]{32}_users$/.test(users ?? "") ||
        states !== users.replace(/_users$/, "_states") || limits !== users.replace(/_users$/, "_limits") ||
        !["code", "proof"].includes(mode) || typeof email !== "string" ||
        typeof password !== "string" || !Number.isSafeInteger(now)) throw new Error();
    connection = await connectDatabase({ uri });
    const User = connection.model("RecoveryProcessUser204", userSchema, users);
    const RecoveryState = connection.model("RecoveryProcessState204", recoveryStateSchema, states);
    const RecoveryLimit = connection.model("RecoveryProcessLimit204", recoveryLimitSchema, limits);
    app = createApp({ database: { connection, models: { User, RecoveryState, RecoveryLimit } },
      tokens: createTokenService({ secret: process.env.JWT_SECRET, now: () => now }),
      store: { load: async () => mockData() }, recovery: {
        secret: process.env.RECOVERY_SECRET, now: () => now, deliver: async () => {},
      } });
    if (mode === "code") {
      const proof = await app.locals.recovery.verifyCode({ email, code, ip: "process-code-204" });
      resetToken = proof.resetToken;
    }
    await app.locals.recovery.resetPassword({ resetToken, password, ip: "process-reset-204" });
    const account = await app.locals.accounts.findByEmail(email);
    result = { ok: true, authVersion: account.user.authVersion };
  } catch {
    result = { ok: false };
  } finally {
    try { await app?.locals.recovery.idle(); } catch { result = { ok: false }; }
    try { await connection?.close(); } catch { result = { ok: false }; }
    process.send?.(result, () => { process.disconnect?.(); });
  }
});
