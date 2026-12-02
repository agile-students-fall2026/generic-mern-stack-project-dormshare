import { randomBytes } from "node:crypto";
import { createApp } from "../../app.js";
import { createTokenService } from "../../services/tokens.js";

// Test callers choose their identity explicitly. These helpers only sign real
// JWTs; production middleware still verifies every token and account revision.
export function createTestApp(options = {}) {
  return createApp({ ...options, tokens: options.tokens ?? createTokenService({ secret: randomBytes(32).toString("hex") }) });
}

export function fixtureToken(app, userId, authVersion = 0) {
  return app.locals.tokens.issue({ id: userId, authVersion });
}
