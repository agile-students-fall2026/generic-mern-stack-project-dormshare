import { createHmac, randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { RecoveryError } from "./recovery.js";
import { createRecoveryRepository } from "./recoveryRepository.js";

const minute = 60000;
const hour = 60 * minute;
const confirmation = { message: "If an account exists for this email, password reset instructions will be sent." };
const unavailable = () => new RecoveryError(503, "Password recovery is temporarily unavailable. Try again later.");
const invalidCode = () => new RecoveryError(400, "This recovery code is invalid or has expired.");
const invalidGrant = () => new RecoveryError(400, "This password reset permission is invalid or has expired.");
const limited = (seconds) => new RecoveryError(429, "Too many attempts. Try again later.", seconds);
const normalize = (value) => typeof value === "string" ? value.trim().toLowerCase() : "";
const validEmail = (value) => /^[^\s@]+@nyu\.edu$/.test(value);

export function createPersistedRecovery({ database, accounts, deliver, secret, now = Date.now, repository,
  generateCode = () => randomInt(100000000).toString().padStart(8, "0"),
  generateToken = () => randomBytes(32).toString("hex"), policy = {} }) {
  const { metadataCapacity = 10000, deliveryCapacity = 20, resetWindowMs = 15 * minute, jobTimeoutMs = 15000 } = policy;
  const validPolicy = Number.isSafeInteger(metadataCapacity) && metadataCapacity > 0 && metadataCapacity <= 10000 &&
    Number.isSafeInteger(deliveryCapacity) && deliveryCapacity > 0 && deliveryCapacity <= 20 &&
    Number.isSafeInteger(resetWindowMs) && resetWindowMs > 0 &&
    Number.isSafeInteger(jobTimeoutMs) && jobTimeoutMs > 0 && jobTimeoutMs <= 20000;
  const key = typeof secret === "string" && secret.trim() && Buffer.byteLength(secret) >= 32 ? secret : null;
  if (!repository && database?.models?.RecoveryState && database.models.RecoveryLimit) {
    repository = createRecoveryRepository({ connection: database.connection, accounts, ...database.models });
  }
  const jobs = new Set();
  let lastTime = -Infinity;
  const clock = () => (lastTime = Math.max(lastTime, now()));
  const digest = (domain, value) => createHmac("sha256", key).update(domain).update("\0").update(value).digest("hex");
  const addressKey = (email) => digest("address", email);
  const ipKey = (ip) => digest("ip", String(ip ?? ""));

  async function run(work) {
    if (!repository || !key || !validPolicy) throw unavailable();
    let result;
    try { result = await repository.transact(work); }
    catch { throw unavailable(); }
    if (result?.error) throw result.error;
    return result;
  }

  async function attempt(tx, scope, keyDigest, time, limit, windowMs, spacingMs = 0) {
    let entry = await tx.getLimit(scope, keyDigest);
    const times = (entry?.times ?? []).filter((value) => value > time - windowMs);
    if (!times.length && await tx.countLimits(scope, time) >= metadataCapacity) return { error: unavailable() };
    const retryAt = Math.max((times.at(-1) ?? -Infinity) + spacingMs,
      times.length >= limit ? times[0] + windowMs : -Infinity);
    if (retryAt > time) return { retryAfter: Math.ceil((retryAt - time) / 1000) };
    times.push(time);
    entry = { ...entry, scope, keyDigest, times, expiresAt: new Date(time + windowMs) };
    await tx.putLimit(entry);
    return { entry };
  }

  function admit(control, time) {
    control.admissions = control.admissions.filter((expiry) => expiry > time);
    if (control.admissions.length >= deliveryCapacity) return false;
    control.admissions.push(time + 25000);
    return true;
  }

  async function charge(ip) {
    return run(async (tx) => {
      const result = await attempt(tx, "verify-ip", ipKey(ip), clock(), 10, resetWindowMs);
      if (result.error) return result;
      if (result.retryAfter) return { error: limited(result.retryAfter) };
      return typeof deliver === "function" ? {} : { error: unavailable() };
    });
  }

  function schedule(work, category) {
    if (jobs.size >= deliveryCapacity) { console.warn(category); return; }
    const job = setImmediate().then(async () => {
      const lease = await run(async (tx) => {
        // Resource leases use wall time, independently of the injected clock
        // used by permission-expiry and rate-window tests.
        const time = Date.now();
        tx.control.jobs = tx.control.jobs.filter((entry) => entry.expiresAt > time);
        if (tx.control.jobs.length >= deliveryCapacity) return null;
        const entry = { id: randomUUID(), expiresAt: time + 45000 };
        tx.control.jobs.push(entry);
        return entry;
      });
      if (!lease) throw unavailable();
      try {
        const duration = Math.min(jobTimeoutMs, lease.expiresAt - Date.now() - 10000);
        if (duration <= 0) throw unavailable();
        const controller = new AbortController();
        const deadline = setTimeout(() => controller.abort(unavailable()), duration);
        try { await work({ ...lease, signal: controller.signal }); }
        finally { clearTimeout(deadline); }
      }
      finally { await run(async (tx) => { tx.control.jobs = tx.control.jobs.filter((entry) => entry.id !== lease.id); }); }
    }).catch(() => { console.warn(category); }).finally(() => { jobs.delete(job); });
    jobs.add(job);
  }

  function currentJob(tx, lease) {
    return !lease.signal.aborted && tx.control.jobs.some((entry) => entry.id === lease.id && entry.expiresAt > Date.now());
  }

  function owned(snapshot, state, kind, time) {
    const active = state?.active;
    return snapshot?.credentials && snapshot.user.kind === "registered" && state?.userId === snapshot.user.id &&
      state.addressDigest === addressKey(normalize(snapshot.user.email)) && active?.kind === kind &&
      active.expiresAt.getTime() > time && active.authVersion === snapshot.credentials.version && active.salt === snapshot.credentials.salt;
  }

  async function prepare(request, snapshot, code, lease) {
    return run(async (tx) => {
      const time = clock();
      const address = await tx.getLimit("request-address", request.addressDigest);
      if (!address || address.requestRevision !== request.revision || time >= request.expiresAt || !currentJob(tx, lease)) return null;
      const recent = (address.recentCodes ?? []).filter((entry) => entry.requestedAt > time - hour);
      const codeDigest = digest("code", `${request.email}\0${code}`);
      if (recent.some((entry) => entry.digest === codeDigest)) return { repeated: true };
      if (recent.length >= 10 || !await tx.guardCredentials(snapshot)) return null;
      recent.push({ digest: codeDigest, requestedAt: request.requestedAt });
      address.recentCodes = recent;
      await tx.putLimit(address);
      const previous = await tx.getState(snapshot.user.id);
      await tx.putState({ userId: snapshot.user.id, addressDigest: request.addressDigest, requestRevision: request.revision,
        active: previous?.active, recentCodes: recent, expiresAt: new Date(Math.max(request.expiresAt, ...recent.map((entry) => entry.requestedAt + hour))) });
      return { codeDigest };
    });
  }

  async function activate(request, snapshot, codeDigest, lease) {
    return run(async (tx) => {
      const time = clock();
      const address = await tx.getLimit("request-address", request.addressDigest);
      if (!address || address.requestRevision !== request.revision || time >= request.expiresAt ||
          !currentJob(tx, lease) || !await tx.guardCredentials(snapshot)) return;
      const state = await tx.getState(snapshot.user.id);
      if (!state) return;
      state.requestRevision = request.revision;
      state.active = { kind: "code", digest: codeDigest, expiresAt: new Date(request.expiresAt), attempts: 0,
        authVersion: snapshot.credentials.version, salt: snapshot.credentials.salt };
      await tx.putState(state);
    });
  }

  async function requestReset({ email: input, ip }) {
    const email = normalize(input);
    if (!validEmail(email)) throw new RecoveryError(400, "Enter a valid NYU email.");
    const request = await run(async (tx) => {
      const time = clock();
      const byIP = await attempt(tx, "request-ip", ipKey(ip), time, 20, hour);
      if (byIP.error) return byIP;
      if (byIP.retryAfter) return { error: limited(byIP.retryAfter) };
      if (typeof deliver !== "function") return { error: unavailable() };
      tx.control.admissions = tx.control.admissions.filter((expiry) => expiry > time);
      if (tx.control.admissions.length >= deliveryCapacity) return { error: unavailable() };
      const byAddress = await attempt(tx, "request-address", addressKey(email), time, 5, hour, minute);
      if (byAddress.error) return byAddress;
      if (byAddress.retryAfter) return null;
      admit(tx.control, time);
      const revision = randomUUID();
      byAddress.entry.requestRevision = revision;
      await tx.putLimit(byAddress.entry);
      return { email, revision, addressDigest: addressKey(email), requestedAt: time, expiresAt: time + 15 * minute };
    });
    if (request) schedule(async (lease) => {
      const snapshot = await accounts.findByEmail(email, { signal: lease.signal });
      lease.signal.throwIfAborted();
      if (!snapshot?.credentials || snapshot.user.kind !== "registered") return;
      let prepared;
      let code;
      for (let tries = 0; tries < 64; tries += 1) {
        code = generateCode();
        if (typeof code !== "string" || !/^\d{8}$/.test(code)) throw unavailable();
        prepared = await prepare(request, snapshot, code, lease);
        if (!prepared?.repeated) break;
      }
      if (!prepared?.codeDigest) return;
      lease.signal.throwIfAborted();
      await deliver({ kind: "password-reset", to: snapshot.user.email, code, expiresAt: request.expiresAt }, { signal: lease.signal });
      lease.signal.throwIfAborted();
      await activate(request, snapshot, prepared.codeDigest, lease);
    }, "Password reset delivery failed.");
    return { ...confirmation };
  }

  async function verifyCode({ email: input, code, ip }) {
    await charge(ip);
    const email = normalize(input);
    if (!validEmail(email)) throw invalidCode();
    const snapshot = await accounts.findByEmail(email);
    const resetToken = generateToken();
    return run(async (tx) => {
      const time = clock();
      const state = snapshot && await tx.getState(snapshot.user.id);
      if (!owned(snapshot, state, "code", time)) return { error: invalidCode() };
      const matches = typeof code === "string" && /^\d{8}$/.test(code) &&
        timingSafeEqual(Buffer.from(state.active.digest, "hex"), Buffer.from(digest("code", `${email}\0${code}`), "hex"));
      if (!matches) {
        state.active.attempts += 1;
        if (state.active.attempts >= 5) delete state.active;
        await tx.putState(state);
        return { error: invalidCode() };
      }
      if (!await tx.guardCredentials(snapshot)) return { error: invalidCode() };
      state.active = { ...state.active, kind: "grant", digest: digest("proof", resetToken), expiresAt: new Date(time + 5 * minute) };
      state.requestRevision = randomUUID();
      state.expiresAt = new Date(Math.max(state.expiresAt.getTime(), state.active.expiresAt.getTime()));
      const address = await tx.getLimit("request-address", state.addressDigest);
      if (address) { delete address.requestRevision; await tx.putLimit(address); }
      await tx.putState(state);
      return { resetToken, expiresIn: 300 };
    });
  }

  async function resetPassword({ resetToken, password, ip }) {
    await charge(ip);
    if (typeof resetToken !== "string" || !/^[a-f0-9]{64}$/.test(resetToken)) throw invalidGrant();
    const proofDigest = digest("proof", resetToken);
    const grant = await run((tx) => tx.getGrant(proofDigest));
    if (!grant?.active || grant.active.expiresAt.getTime() <= clock()) throw invalidGrant();
    if (typeof password !== "string" || password.length < 8 || password.length > 128) {
      throw new RecoveryError(400, "Enter a password between 8 and 128 characters.");
    }
    const snapshot = await accounts.findById(grant.userId);
    if (!owned(snapshot, grant, "grant", clock())) throw invalidGrant();
    const salt = randomBytes(16).toString("hex");
    const hash = scryptSync(password, salt, 32);
    const result = await run(async (tx) => {
      const time = clock();
      const state = await tx.getGrant(proofDigest);
      if (!owned(snapshot, state, "grant", time) || !await tx.changePassword(snapshot, { salt, hash })) return { error: invalidGrant() };
      await tx.deleteState(state.userId);
      const address = await tx.getLimit("request-address", state.addressDigest);
      if (address) { delete address.requestRevision; await tx.putLimit(address); }
      return { notice: admit(tx.control, time) };
    });
    if (result.notice) schedule((lease) => deliver({ kind: "password-changed", to: snapshot.user.email }, { signal: lease.signal }), "Password change notice failed.");
    else console.warn("Password change notice failed.");
    return { message: "Password updated. Sign in with your new password." };
  }

  async function idle() { while (jobs.size) await Promise.all(jobs); }
  return { requestReset, verifyCode, resetPassword, idle };
}
