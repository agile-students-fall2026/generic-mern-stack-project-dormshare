import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { HttpError } from "../errors.js";
import { createVerificationRepository } from "./verificationRepository.js";

const minute = 60000;
const hour = 60 * minute;
const invalid = () => new HttpError(400, "This verification code is invalid or has expired.");
const unavailable = () => new HttpError(503, "Email verification is temporarily unavailable. Try again later.");
const limited = (retryAfter) => new HttpError(429, "Too many attempts. Try again later.", { retryAfter });
const normalize = (email) => typeof email === "string" ? email.trim().toLowerCase() : "";
const validEmail = (email) => /^[^\s@]+@nyu\.edu$/.test(email);

export function createVerification({ database, deliver, secret, now = Date.now, repository,
  generateCode = () => randomInt(1000000).toString().padStart(6, "0") } = {}) {
  if (!repository && database?.models?.User && database.models.VerificationLimit) repository = createVerificationRepository(database);
  const key = typeof secret === "string" && secret.trim() && Buffer.byteLength(secret) >= 32 ? secret : null;
  const available = () => Boolean(repository && key && typeof deliver === "function");
  const digest = (domain, value) => createHmac("sha256", key).update(`signup-${domain}\0`).update(value).digest("hex");
  const jobs = new Set();
  let lastTime = -Infinity;
  const clock = () => (lastTime = Math.max(lastTime, now()));

  async function run(work) {
    if (!available()) throw unavailable();
    let outcome;
    try { outcome = await repository.transact(work); }
    catch { throw unavailable(); }
    if (outcome?.error) throw outcome.error;
    return outcome;
  }

  async function attempt(tx, scope, keyDigest, time, count, window, spacing = 0) {
    const entry = await tx.getLimit(scope, keyDigest);
    const times = (entry?.times ?? []).filter((previous) => previous > time - window);
    if (!times.length && await tx.countLimits(scope, time) >= 10000) return { error: unavailable() };
    const retryAt = Math.max((times.at(-1) ?? -Infinity) + spacing, times.length >= count ? times[0] + window : -Infinity);
    if (retryAt > time) return { error: limited(Math.ceil((retryAt - time) / 1000)) };
    await tx.putLimit({ scope, keyDigest, times: [...times, time], expiresAt: new Date(time + window) });
    return {};
  }

  async function begin(email, ip) {
    return run(async (tx) => {
      const time = clock();
      const byIP = await attempt(tx, "request-ip", digest("ip", String(ip ?? "")), time, 20, hour);
      if (byIP.error) return byIP;
      const byAddress = await attempt(tx, "request-address", digest("address", email), time, 5, hour, minute);
      if (byAddress.error) return byAddress;
      // Public reservations have a fixed duration for every address. Provider
      // completion and private delivery leases cannot release this capacity.
      tx.control.admissions = (tx.control.admissions ?? []).filter((expiry) => expiry > time);
      if (tx.control.admissions.length >= 20) return { error: unavailable() };
      tx.control.admissions.push(time + 25000);
      const user = await tx.findUser(email);
      if (!user || user.kind !== "registered" || user.emailVerified) return null;
      tx.control.jobs = tx.control.jobs.filter((job) => job.expiresAt > Date.now());
      if (tx.control.jobs.length >= 20) return null;
      const recentCodes = (user.verification?.recentCodes ?? []).filter((entry) => entry.requestedAt > time - hour);
      if (recentCodes.length >= 5) return { error: unavailable() };
      let code;
      let codeDigest;
      for (let tries = 0; tries < 64; tries += 1) {
        code = generateCode();
        if (typeof code !== "string" || !/^\d{6}$/.test(code)) return { error: unavailable() };
        codeDigest = digest("code", `${email}\0${code}`);
        if (!recentCodes.some((entry) => entry.digest === codeDigest)) break;
        codeDigest = null;
      }
      if (!codeDigest) return { error: unavailable() };
      const revision = randomUUID();
      if (!await tx.prepareUser({ id: user.id, email, revision, recentCodes: [...recentCodes, { digest: codeDigest, requestedAt: time }] })) return null;
      const lease = { id: revision, expiresAt: Date.now() + 45000 };
      tx.control.jobs.push(lease);
      return { id: user.id, email, revision, code, codeDigest, expiresAt: time + 15 * minute, lease };
    });
  }

  async function finish(request, succeeded, signal) {
    return run(async (tx) => {
      const owned = tx.control.jobs.some((job) => job.id === request.revision && job.expiresAt > Date.now());
      tx.control.jobs = tx.control.jobs.filter((job) => job.id !== request.revision);
      const activated = succeeded && owned && !signal.aborted && request.expiresAt > clock() && await tx.activateUser({
        ...request, active: { digest: request.codeDigest, expiresAt: new Date(request.expiresAt), attempts: 0 },
      });
      if (!activated) await tx.clearPending(request);
      return Boolean(activated);
    });
  }

  async function send(request) {
    const controller = new AbortController();
    let timeout;
    try {
      await Promise.race([
        Promise.resolve().then(() => deliver({ kind: "email-verification", to: request.email,
          code: request.code, expiresAt: request.expiresAt }, { signal: controller.signal })),
        new Promise((_, reject) => { timeout = setTimeout(() => { controller.abort(); reject(unavailable()); }, 10000); }),
      ]);
      return await finish(request, true, controller.signal);
    } catch {
      controller.abort();
      await finish(request, false, controller.signal).catch(() => {});
      console.warn("Verification email delivery failed.");
      return false;
    } finally { clearTimeout(timeout); }
  }

  async function request({ email: input, ip }) {
    const email = normalize(input);
    if (!validEmail(email)) throw new HttpError(400, "Enter a valid NYU email.");
    const prepared = await begin(email, ip);
    if (!prepared) return { delivery: "not-required", retryAfterSeconds: 60 };
    const job = send(prepared);
    jobs.add(job);
    try { return { delivery: await job ? "sent" : "failed", retryAfterSeconds: 60 }; }
    finally { jobs.delete(job); }
  }

  async function resend({ email: input, ip }) {
    const email = normalize(input);
    if (!validEmail(email)) throw new HttpError(400, "Enter a valid NYU email.");
    const prepared = await begin(email, ip);
    if (prepared) {
      // Acknowledgement never waits for provider latency or delivery outcome.
      // Admission and the shared lease were already committed by begin().
      const job = setImmediate().then(() => send(prepared))
        .catch(() => { console.warn("Verification email delivery failed."); })
        .finally(() => { jobs.delete(job); });
      jobs.add(job);
    }
    return { message: "If this email needs verification, a code will be sent.", retryAfterSeconds: 60 };
  }

  async function verify({ email: input, code, ip }) {
    const email = normalize(input);
    return run(async (tx) => {
      const time = clock();
      const charged = await attempt(tx, "verify-ip", digest("verify-ip", String(ip ?? "")), time, 10, 15 * minute);
      if (charged.error) return charged;
      if (!validEmail(email)) return { error: invalid() };
      const user = await tx.findUser(email);
      const active = user?.verification?.active;
      if (!user || user.emailVerified || !active || active.expiresAt.getTime() <= time || active.attempts >= 5) return { error: invalid() };
      const matches = typeof code === "string" && /^\d{6}$/.test(code) && timingSafeEqual(
        Buffer.from(active.digest, "hex"), Buffer.from(digest("code", `${email}\0${code}`), "hex"));
      const identity = { id: user.id, email, digest: active.digest, time };
      if (!matches) { await tx.rejectCode(identity); return { error: invalid() }; }
      const verified = await tx.consumeUser(identity);
      return verified ? { user: verified } : { error: invalid() };
    });
  }

  async function idle() { while (jobs.size) await Promise.all(jobs); }
  return { available, request, resend, verify, idle };
}
