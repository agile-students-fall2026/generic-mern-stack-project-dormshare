import assert from "node:assert/strict";
import { describe, it } from "mocha";
import { decodeJwt, decodeProtectedHeader, SignJWT, UnsecuredJWT } from "jose";
import { HttpError } from "../errors.js";
import { createTokenService } from "../services/tokens.js";

const secret = "synthetic-signing-secret-for-token-tests-202";
const key = new TextEncoder().encode(secret);
const time = 1_800_000_000;
const threeDays = 3 * 24 * 3600;
const identity = { id: "account-student", authVersion: 3 };
const claims = () => ({ sub: identity.id, authVersion: identity.authVersion,
  iss: "dormshare", aud: "dormshare-web", iat: time, exp: time + threeDays });
const invalid = (error) => error instanceof HttpError && error.status === 401 &&
  error.message === "Invalid or expired session.";
const service = (options = {}) => createTokenService({ secret, now: () => time * 1000, ...options });
const sign = (payload = claims(), header = { alg: "HS256", typ: "JWT" }, signingKey = key) =>
  new SignJWT(payload).setProtectedHeader(header).sign(signingKey);

describe("Signed JWT service (#202)", () => {
  it("issues the agreed claims and returns only verified identity", async () => {
    const tokens = service({ now: () => time * 1000 + 999 });
    const token = await tokens.issue({ ...identity, passwordHash: "private-field", email: "private@nyu.edu" });
    assert.deepEqual(decodeProtectedHeader(token), { alg: "HS256", typ: "JWT" });
    assert.deepEqual(decodeJwt(token), claims());
    assert.deepEqual(await tokens.verify(token), { sub: identity.id, authVersion: 3 });
    assert.equal(token.includes("private-field"), false);
  });

  it("requires a configured nonblank secret with at least 32 UTF-8 bytes", async () => {
    for (const value of [undefined, null, 123, "", " ".repeat(40), "a".repeat(31), "é".repeat(15)]) {
      assert.throws(() => service({ secret: value }), (error) =>
        error.message === "Set JWT_SECRET to a nonblank signing secret of at least 32 UTF-8 bytes.");
    }
    const tokens = service({ secret: "é".repeat(16) });
    assert.deepEqual(await tokens.verify(await tokens.issue(identity)), { sub: identity.id, authVersion: 3 });
  });

  it("rejects invalid identities and auth versions when issuing", async () => {
    const tokens = service();
    for (const user of [undefined, null, {}, { ...identity, id: "" }, { ...identity, id: " user" },
      { ...identity, id: "user " }, { ...identity, id: 1 }, { ...identity, id: "a".repeat(101) },
      ...[undefined, -1, 0.5, "3", Infinity, Number.MAX_SAFE_INTEGER + 1].map((authVersion) => ({ ...identity, authVersion }))]) {
      await assert.rejects(tokens.issue(user), invalid);
    }
    assert.deepEqual(await tokens.verify(await tokens.issue({ id: "a".repeat(100), authVersion: 0 })),
      { sub: "a".repeat(100), authVersion: 0 });
  });

  it("rejects tampering and signatures produced with another key", async () => {
    const tokens = service();
    const token = await tokens.issue(identity);
    const parts = token.split(".");
    parts[1] = Buffer.from(JSON.stringify({ ...claims(), authVersion: 99 })).toString("base64url");
    await assert.rejects(tokens.verify(parts.join(".")), invalid);
    await assert.rejects(tokens.verify(await sign(claims(), undefined, new TextEncoder().encode("different-synthetic-secret-for-tests"))), invalid);
  });

  it("rejects malformed tokens without exposing diagnostics", async () => {
    const tokens = service();
    for (const token of [undefined, null, 1, {}, "", "not-a-token", "a.b.c", "private-token-value.a.b"]) {
      await assert.rejects(tokens.verify(token), invalid);
    }
  });

  it("pins HS256 and requires the JWT type header", async () => {
    const tokens = service();
    await assert.rejects(tokens.verify(new UnsecuredJWT(claims()).encode()), invalid);
    for (const header of [{ alg: "HS384", typ: "JWT" }, { alg: "HS256" }, { alg: "HS256", typ: "other" }]) {
      await assert.rejects(tokens.verify(await sign(claims(), header)), invalid);
    }
  });

  it("rejects wrong issuer and audience", async () => {
    const tokens = service();
    for (const changes of [{ iss: "different-issuer" }, { aud: "different-audience" }]) {
      await assert.rejects(tokens.verify(await sign({ ...claims(), ...changes })), invalid);
    }
  });

  it("requires every identity, issuer, audience and time claim", async () => {
    const tokens = service();
    for (const field of ["sub", "authVersion", "iss", "aud", "iat", "exp"]) {
      const payload = claims();
      delete payload[field];
      await assert.rejects(tokens.verify(await sign(payload)), invalid);
    }
  });

  it("rejects signed malformed identities and versions", async () => {
    const tokens = service();
    for (const changes of [
      ...["", " user", "user ", 1, "a".repeat(101)].map((sub) => ({ sub })),
      ...[null, -1, 0.5, "3", Number.MAX_SAFE_INTEGER + 1].map((authVersion) => ({ authVersion })),
    ]) await assert.rejects(tokens.verify(await sign({ ...claims(), ...changes })), invalid);
  });

  it("rejects future issue times and fractional or unsafe numeric dates", async () => {
    const tokens = service();
    for (const changes of [{ iat: time + 1 }, { iat: time - 0.5 }, { exp: time + 3599.5 },
      { iat: Number.MAX_SAFE_INTEGER + 1 }, { exp: Number.MAX_SAFE_INTEGER + 1 }]) {
      await assert.rejects(tokens.verify(await sign({ ...claims(), ...changes })), invalid);
    }
  });

  it("expires at the exact three-day boundary", async () => {
    let now = time * 1000;
    const tokens = service({ now: () => now });
    const token = await tokens.issue(identity);
    now = (time + threeDays) * 1000 - 1;
    assert.deepEqual(await tokens.verify(token), { sub: identity.id, authVersion: 3 });
    now += 1;
    await assert.rejects(tokens.verify(token), invalid);
  });

  it("allows shorter lifetimes but rejects inverted and overlong lifetimes", async () => {
    const tokens = service();
    assert.deepEqual(await tokens.verify(await sign({ ...claims(), exp: time + 60 })),
      { sub: identity.id, authVersion: 3 });
    for (const changes of [{ exp: time }, { exp: time - 1 }, { exp: time + threeDays + 1 },
      { iat: time - threeDays - 1, exp: time + 1 }]) {
      await assert.rejects(tokens.verify(await sign({ ...claims(), ...changes })), invalid);
    }
  });
});
