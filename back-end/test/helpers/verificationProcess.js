import { atlasDatabaseName, connectDatabase } from "../../database/connection.js";
import { userSchema } from "../../models/user.js";
import { verificationLimitSchema } from "../../models/verificationLimit.js";
import { createVerification } from "../../services/verification.js";

// The parent supplies synthetic test permissions through private IPC. This
// process never loads application configuration or sends an email.
process.once("message", async ({ email, code, secret, time }) => {
  let connection;
  let ok = false;
  try {
    const uri = process.env.TEST_MONGODB_URI;
    const prefix = process.env.VERIFICATION_TEST_PREFIX;
    if (!/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri)) ||
        !/^test239_[a-f0-9]{32}$/.test(prefix ?? "")) throw new Error();
    connection = await connectDatabase({ uri });
    const User = connection.model("ChildVerificationUser", userSchema, `${prefix}_users`);
    const VerificationLimit = connection.model("ChildVerificationLimit", verificationLimitSchema, `${prefix}_limits`);
    const verification = createVerification({ database: { connection, models: { User, VerificationLimit } },
      secret, now: () => time, deliver: async () => { throw new Error("No delivery is permitted in this check"); } });
    const result = await verification.verify({ email, code, ip: "synthetic-fresh-process" });
    ok = result.user.emailVerified === true;
  } catch { ok = false; }
  finally {
    try { await connection?.close(); } catch { ok = false; }
    process.send?.({ ok }, () => process.disconnect?.());
  }
});
