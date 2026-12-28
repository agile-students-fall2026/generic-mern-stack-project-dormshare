import { fileURLToPath } from "node:url";
import { loadEnvironment, recoveryConfiguration } from "./config.js";
import { atlasDatabaseName } from "./database/connection.js";
import { createTokenService } from "./services/tokens.js";
import { listingPhotoConfiguration } from "./services/cloudinaryPhotos.js";

loadEnvironment({ directory: fileURLToPath(new URL(".", import.meta.url)) });
const env = process.env;
const valid = (validate) => {
  try { validate(); return true; }
  catch { return false; }
};
const port = env.PORT === undefined ? 3001 : Number(env.PORT);
const checks = [
  ["NODE_ENV", env.NODE_ENV === "production"],
  ["DEMO_LOGIN_ENABLED", env.DEMO_LOGIN_ENABLED === "false"],
  ["MONGODB_URI", valid(() => {
    if (/^dormshare_test(?:_|$)/i.test(atlasDatabaseName(env.MONGODB_URI?.trim()))) throw new Error();
  })],
  ["JWT_SECRET", valid(() => createTokenService({ secret: env.JWT_SECRET }))],
  ["RECOVERY_CONFIGURATION", Boolean(recoveryConfiguration(env))],
  ["DISTINCT_SECRETS", Boolean(env.JWT_SECRET?.trim() && env.RECOVERY_SECRET?.trim() && env.JWT_SECRET !== env.RECOVERY_SECRET)],
  ["PORT", Number.isInteger(port) && port >= 1 && port <= 65535],
];
if (env.PHOTO_STORAGE || env.RENDER === "true") {
  checks.push(["PHOTO_STORAGE", valid(() => {
    const options = listingPhotoConfiguration(env);
    if (env.RENDER === "true" && !options.cloudinary) throw new Error();
  })]);
}

// Only fixed labels/statuses leave this process. Never print inputs or errors.
for (const [name, passed] of checks) console.log(`${name}: ${passed ? "OK" : "INVALID"}`);
process.exitCode = checks.every(([, passed]) => passed) ? 0 : 1;
