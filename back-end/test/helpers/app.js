import { createHash, randomBytes, randomInt } from "node:crypto";
import { createApp } from "../../app.js";
import { createTokenService } from "../../services/tokens.js";
import { createVerification } from "../../services/verification.js";
import { HttpError } from "../../errors.js";

// Test callers choose their identity explicitly. These helpers only sign real
// JWTs; production middleware still verifies every token and account revision.
export function createTestApp(options = {}) {
  const messages = [];
  let app;
  const verification = options.verification ?? (options.database?.models?.VerificationLimit ? createVerification({
    database: options.database, secret: "Synthetic stable signup verification test secret",
    deliver: async (message) => { messages.push(message); },
  }) : {
    // Legacy feature fixtures explicitly inject this adapter. Production never
    // exposes codes or chooses process-memory verification.
    available: () => true,
    async request({ email }) {
      const normalized = email.trim().toLowerCase();
      const accounts = app.locals.accounts;
      const snapshot = await accounts.findByEmail?.(normalized);
      if (!snapshot || snapshot.user.emailVerified) return { delivery: "not-required", retryAfterSeconds: 60 };
      const code = String(randomInt(1000000)).padStart(6, "0");
      if (options.database?.models?.User) {
        await options.database.models.User.updateOne({ id: snapshot.user.id }, {
          $set: { verificationDigest: createHash("sha256").update(code).digest("hex") },
        });
      } else snapshot.credentials.code = code;
      messages.push({ kind: "email-verification", to: normalized, code, expiresAt: Date.now() + 900000 });
      return { delivery: "sent", retryAfterSeconds: 60 };
    },
    async verify({ email, code }) {
      const snapshot = await app.locals.accounts.verify(email, code);
      if (!snapshot) throw new HttpError(400, "Invalid verification code.");
      return { user: Object.fromEntries(["id", "email", "displayName", "campusArea", "emailVerified"].map((key) => [key, snapshot.user[key]])) };
    },
    async resend(input) {
      await this.request(input);
      return { message: "If this email needs verification, a code will be sent.", retryAfterSeconds: 60 };
    },
    idle: async () => {},
  });
  app = createApp({ ...options, verification, tokens: options.tokens ?? createTokenService({ secret: randomBytes(32).toString("hex") }) });
  app.locals.verificationMessages = messages;
  return app;
}

export function fixtureToken(app, userId, authVersion = 0) {
  return app.locals.tokens.issue({ id: userId, authVersion });
}
