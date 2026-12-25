import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { describe, it } from "mocha";

const backend = fileURLToPath(new URL("../", import.meta.url));
const settings = {
  NODE_ENV: "production", DEMO_LOGIN_ENABLED: "false", PORT: "3001",
  MONGODB_URI: "mongodb+srv://fixture-user:fixture-password@unreachable.mongodb.net/private_fixture_db",
  JWT_SECRET: "Synthetic JWT signing key for production checks",
  RECOVERY_SECRET: "Different synthetic recovery key for production checks",
  BREVO_API_KEY: "fixture-brevo-key", RECOVERY_FROM: "private-sender@example.test",
  RECOVERY_FROM_NAME: "Synthetic private sender",
};
const labels = ["NODE_ENV", "DEMO_LOGIN_ENABLED", "MONGODB_URI", "JWT_SECRET", "RECOVERY_CONFIGURATION", "DISTINCT_SECRETS", "PORT"];

function check(overrides = {}) {
  const result = spawnSync(process.execPath, ["check-production-config.js"], {
    cwd: backend, env: { ...settings, ...overrides }, encoding: "utf8", timeout: 5000,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.stderr, "");
  return result;
}

describe("Offline production configuration preflight (#265)", () => {
  it("requires complete cloud storage on Render without printing provider values", () => {
    const missing = check({ RENDER: "true", PHOTO_STORAGE: "cloudinary", CLOUDINARY_API_SECRET: "private-cloud-sentinel" });
    assert.equal(missing.status, 1);
    assert.match(missing.stdout, /PHOTO_STORAGE: INVALID/);
    assert.equal(missing.stdout.includes("private-cloud-sentinel"), false);
    const complete = check({ RENDER: "true", PHOTO_STORAGE: "cloudinary", CLOUDINARY_CLOUD_NAME: "fixture-cloud",
      CLOUDINARY_API_KEY: "fixture-cloud-key", CLOUDINARY_API_SECRET: "private-cloud-sentinel" });
    assert.equal(complete.status, 0);
    assert.match(complete.stdout, /PHOTO_STORAGE: OK/);
    assert.equal(check({ RENDER: "true", PHOTO_STORAGE: "local" }).status, 1);
  });
  it("accepts complete settings without contacting the unreachable database or email provider", () => {
    const result = check();
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.equal(result.stdout, labels.map((name) => `${name}: OK\n`).join(""));
  });

  it("reports all configuration failures and never echoes inputs or validator errors", () => {
    const result = check({
      NODE_ENV: "private-invalid-mode", DEMO_LOGIN_ENABLED: "true", PORT: "private-invalid-port",
      MONGODB_URI: "mongodb://private-user:private-password@private-host/private-db",
      JWT_SECRET: "private-short-key", RECOVERY_SECRET: "private-short-key",
      RECOVERY_FROM: "private-invalid-sender",
    });
    assert.equal(result.status, 1);
    assert.equal(result.stderr, "");
    assert.equal(result.stdout, labels.map((name) => `${name}: INVALID\n`).join(""));
    for (const value of Object.values(settings)) assert.equal(result.stdout.includes(value), false);
  });

  it("rejects dedicated test databases without exposing the database name or URI", () => {
    for (const database of ["dormshare_test", "dormshare_test_sprint4", "dormshare_test_sprint_4", "dormshare_test_", "DORMSHARE_TEST_PRIVATE", "%64ormshare_test"]) {
      const result = check({ MONGODB_URI: settings.MONGODB_URI.replace("private_fixture_db", database) });
      assert.equal(result.status, 1);
      assert.equal(result.stdout, labels.map((name) => `${name}: ${name === "MONGODB_URI" ? "INVALID" : "OK"}\n`).join(""));
    }
  });

  it("accepts application databases outside the reserved test-name family", () => {
    for (const database of ["dormshare", "dormshare_production", "dormshare_testing"]) {
      assert.equal(check({ MONGODB_URI: settings.MONGODB_URI.replace("private_fixture_db", database) }).status, 0);
    }
  });

  it("requires explicit production mode and disabled demo login", () => {
    for (const overrides of [{ NODE_ENV: "" }, { NODE_ENV: "development" }, { DEMO_LOGIN_ENABLED: "" }, { DEMO_LOGIN_ENABLED: "true" }]) {
      const result = check(overrides);
      assert.equal(result.status, 1);
      assert.match(result.stdout, /(?:NODE_ENV|DEMO_LOGIN_ENABLED): INVALID/);
    }
  });

  it("rejects reused signing keys and incomplete email configuration", () => {
    for (const overrides of [{ RECOVERY_SECRET: settings.JWT_SECRET }, { BREVO_API_KEY: "" }, { RECOVERY_FROM: "invalid" }]) {
      assert.equal(check(overrides).status, 1);
    }
  });

  it("uses UTF-8 key lengths and rejects port zero for production", () => {
    assert.equal(check({ JWT_SECRET: "é".repeat(16), RECOVERY_SECRET: "界".repeat(11) }).status, 0);
    for (const PORT of ["0", "65536", "1.5", ""]) assert.equal(check({ PORT }).status, 1);
  });

  it("keeps the production example free of usable credentials and ignores private env variants", () => {
    const example = dotenv.parse(readFileSync(`${backend}.env.production.example`));
    assert.equal(example.NODE_ENV, "production");
    assert.equal(example.DEMO_LOGIN_ENABLED, "false");
    for (const name of ["MONGODB_URI", "JWT_SECRET", "RECOVERY_SECRET", "BREVO_API_KEY", "RECOVERY_FROM"]) assert.equal(example[name], "");
    for (const path of ["back-end/.env.production", "back-end/.env.staging", "front-end/.env.production"]) {
      const result = spawnSync("git", ["check-ignore", "--no-index", "-q", path], { cwd: `${backend}..` });
      assert.equal(result.status, 0);
    }
    assert.equal(spawnSync("git", ["check-ignore", "--no-index", "-q", "back-end/.env.production.example"], { cwd: `${backend}..` }).status, 1);
  });
});
