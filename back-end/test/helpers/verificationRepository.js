// An explicit test repository. Production verification never selects this store.
export function memoryVerificationRepository(users = []) {
  const accounts = new Map(users.map((user) => [user.email, structuredClone(user)]));
  const limits = new Map();
  const control = { admissions: [], jobs: [] };
  let queue = Promise.resolve();
  const eligible = (input) => {
    const user = accounts.get(input.email);
    return user?.id === input.id && user.kind === "registered" && !user.emailVerified ? user : null;
  };
  const active = (input) => {
    const user = eligible(input);
    const value = user?.verification?.active;
    return value && value.digest === input.digest && value.expiresAt.getTime() > input.time && value.attempts < 5 ? user : null;
  };
  const context = {
    control,
    getLimit: async (scope, key) => structuredClone(limits.get(`${scope}:${key}`) ?? null),
    putLimit: async (value) => { limits.set(`${value.scope}:${value.keyDigest}`, structuredClone(value)); },
    countLimits: async (scope, time) => {
      for (const [key, value] of limits) if (value.scope === scope && value.expiresAt.getTime() <= time) limits.delete(key);
      return [...limits.values()].filter((value) => value.scope === scope).length;
    },
    findUser: async (email) => structuredClone(accounts.get(email) ?? null),
    prepareUser: async (input) => {
      const user = eligible(input);
      if (!user) return false;
      user.verification = { ...user.verification, pendingRevision: input.revision, recentCodes: structuredClone(input.recentCodes) };
      return true;
    },
    activateUser: async (input) => {
      const user = eligible(input);
      if (!user || user.verification?.pendingRevision !== input.revision) return false;
      user.verification.active = structuredClone(input.active);
      delete user.verification.pendingRevision;
      return true;
    },
    clearPending: async (input) => {
      const user = eligible(input);
      if (user?.verification?.pendingRevision === input.revision) delete user.verification.pendingRevision;
    },
    consumeUser: async (input) => {
      const user = active(input);
      if (!user) return null;
      user.emailVerified = true;
      delete user.verification;
      delete user.verificationDigest;
      return Object.fromEntries(["id", "email", "displayName", "campusArea", "emailVerified"].map((key) => [key, user[key]]));
    },
    rejectCode: async (input) => {
      const user = active(input);
      if (!user) return false;
      user.verification.active.attempts += 1;
      return true;
    },
  };
  return { accounts, limits, control, transact(work) {
    const result = queue.then(() => work(context));
    queue = result.catch(() => {});
    return result;
  } };
}
