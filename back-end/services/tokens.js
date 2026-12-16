import { jwtVerify, SignJWT } from "jose";
import { HttpError } from "../errors.js";

// Sign-in lasts three days (#307). The browser keeps the token in localStorage until then.
const lifetime = 3 * 24 * 3600;
const invalid = () => new HttpError(401, "Invalid or expired session.");
const validIdentity = (sub, authVersion) => typeof sub === "string" && sub.length > 0 &&
  sub.length <= 100 && sub === sub.trim() && Number.isSafeInteger(authVersion) && authVersion >= 0;

export function createTokenService({ secret, now = Date.now } = {}) {
  if (typeof secret !== "string" || !secret.trim() || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("Set JWT_SECRET to a nonblank signing secret of at least 32 UTF-8 bytes.");
  }
  const key = new TextEncoder().encode(secret);
  return {
    async issue(user) {
      try {
        if (!validIdentity(user?.id, user?.authVersion)) throw invalid();
        const issuedAt = Math.floor(now() / 1000);
        if (!Number.isSafeInteger(issuedAt) || !Number.isSafeInteger(issuedAt + lifetime)) throw invalid();
        return await new SignJWT({ authVersion: user.authVersion })
          .setProtectedHeader({ alg: "HS256", typ: "JWT" })
          .setIssuer("dormshare").setAudience("dormshare-web").setSubject(user.id)
          .setIssuedAt(issuedAt).setExpirationTime(issuedAt + lifetime).sign(key);
      } catch {
        throw invalid();
      }
    },
    async verify(token) {
      try {
        const { payload } = await jwtVerify(token, key, {
          algorithms: ["HS256"], typ: "JWT", issuer: "dormshare", audience: "dormshare-web",
          currentDate: new Date(now()), maxTokenAge: lifetime,
          requiredClaims: ["sub", "iat", "exp", "authVersion"],
        });
        if (!validIdentity(payload.sub, payload.authVersion) || !Number.isSafeInteger(payload.iat) ||
            !Number.isSafeInteger(payload.exp) || payload.exp <= payload.iat || payload.exp - payload.iat > lifetime) {
          throw invalid();
        }
        return { sub: payload.sub, authVersion: payload.authVersion };
      } catch {
        throw invalid();
      }
    },
  };
}
