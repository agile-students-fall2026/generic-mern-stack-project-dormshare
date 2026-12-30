import { createHash, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { HttpError } from "../errors.js";
import { createWindowAdmission } from "./requestAdmission.js";

const deriveKey = promisify(scrypt);
const minute = 60_000;
const limited = (retryAfter) => new HttpError(429, "Too many attempts. Try again later.", { retryAfter });

// Admission happens before account lookup, password work or account creation.
// Limits are per app process. The fixed global budget also bounds work when a
// caller rotates addresses, and the maps never grow beyond their fixed capacity.
export function createAuthProtection({ now = Date.now } = {}) {
  const admit = createWindowAdmission({ now });
  const policies = {
    login: { ip: 30, address: 10, window: 15 * minute, global: 120 },
    signup: { ip: 10, address: 3, window: 60 * minute, global: 20 },
  };
  let hashing = 0;

  return {
    attempt(kind, { ip, email }) {
      const policy = policies[kind];
      // Charge the global and IP budgets even when the address is already limited.
      const address = createHash("sha256").update(email).digest("hex");
      admit([
        { key: `${kind}:global`, limit: policy.global, windowMs: minute },
        { key: `${kind}:ip:${String(ip ?? "")}`, limit: policy.ip, windowMs: policy.window },
        { key: `${kind}:address:${address}`, limit: policy.address, windowMs: policy.window },
      ]);
    },
    async hash(password, salt) {
      // Do not queue unbounded work in libuv, or block the server event loop.
      if (hashing >= 4) throw limited(1);
      hashing += 1;
      try { return await deriveKey(password, salt, 32); }
      finally { hashing -= 1; }
    },
  };
}
