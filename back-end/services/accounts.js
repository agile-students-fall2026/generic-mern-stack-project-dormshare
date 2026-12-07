import { createHash, randomUUID } from "node:crypto";
import { HttpError } from "../errors.js";

const emailOf = (value) => typeof value === "string" ? value.trim().toLowerCase() : "";
const digestOf = (value) => createHash("sha256").update(value).digest("hex");
const privateFields = "+salt +passwordHash +verificationDigest";
const duplicate = () => new HttpError(409, "An account with this email already exists.");
const fixtureKind = (user) => user.kind ?? (user.id.startsWith("account-") ? "registered" : "demo");
const sample = (user) => ({ id: user.id, kind: "demo", name: user.name,
  displayName: user.displayName ?? user.name, campusArea: user.campusArea ?? "", emailVerified: false });

function snapshot(user, credentials, fixture = false) {
  if (!user) return null;
  return {
    user: fixture ? { ...user, kind: fixtureKind(user), authVersion: user.authVersion ?? 0 } : user,
    credentials: fixture ? credentials : user.kind === "registered" ? {
      salt: user.salt,
      hash: Buffer.from(Buffer.isBuffer(user.passwordHash) ? user.passwordHash : user.passwordHash.buffer),
      version: user.authVersion,
    } : undefined,
    identity: { id: user.id, email: emailOf(user.email) },
    ...(fixture ? { source: user } : {}),
  };
}

export function createAccounts({ User, store, auth }) {
  if (User) {
    const bind = (query, session) => session ? query.session(session) : query;
    const read = async (query, session, signal) => {
      if (signal) query.setOptions({ signal, maxTimeMS: 10000 });
      return snapshot(await bind(query, session).select(privateFields).lean());
    };
    const condition = (account) => ({ id: account.identity.id, kind: "registered", email: account.identity.email,
      authVersion: account.credentials?.version, salt: account.credentials?.salt });
    return {
      persistent: true,
      findByEmail: (email, { session, signal } = {}) => read(User.findOne({ email: emailOf(email), kind: "registered" }), session, signal),
      findById: (id, { session, signal } = {}) => read(User.findOne({ id }), session, signal),
      async create(user, credentials) {
        try {
          const document = await User.create({ ...user, email: emailOf(user.email), kind: "registered", authVersion: 0,
            salt: credentials.salt, passwordHash: credentials.hash,
            ...(credentials.code === undefined ? {} : { verificationDigest: digestOf(credentials.code) }) });
          return snapshot(document.toObject({ transform: false }));
        } catch (error) {
          if (error.code === 11000) throw duplicate();
          throw error;
        }
      },
      verify: (email, code) => read(User.findOneAndUpdate({
        email: emailOf(email), kind: "registered", verificationDigest: digestOf(code),
      }, { $set: { emailVerified: true }, $unset: { verificationDigest: "" } }, { returnDocument: "after", runValidators: true })),
      updateProfile: (id, { displayName, campusArea }) => read(User.findOneAndUpdate({ id, kind: "registered" }, {
        $set: { name: displayName, displayName, campusArea },
      }, { returnDocument: "after", runValidators: true })),
      async isCurrent(account, { session } = {}) {
        return Boolean(account?.credentials && await bind(User.findOne(condition(account)), session).select("id").lean());
      },
      async guardCredentials(account, { session } = {}) {
        if (!account?.credentials) return false;
        return Boolean(await bind(User.findOneAndUpdate(condition(account), {
          $set: { recoveryFence: randomUUID() },
        }, { returnDocument: "after", runValidators: true }), session).select("id").lean());
      },
      async changePassword(account, { salt, hash }, { session } = {}) {
        if (!Number.isSafeInteger(account?.credentials?.version) || account.credentials.version < 0 ||
            account.credentials.version >= Number.MAX_SAFE_INTEGER) return false;
        return Boolean(await bind(User.findOneAndUpdate(condition(account), {
          $set: { salt, passwordHash: hash }, $inc: { authVersion: 1 },
        }, { returnDocument: "after", runValidators: true }), session).select("id").lean());
      },
      async demoUsers() {
        return (await User.find({ kind: "demo" }).select("id kind name displayName campusArea").lean()).map(sample);
      },
      // ids narrows the lookup to the students a caller needs; omit it for everyone.
      async directory(ids) {
        return (await User.find(ids ? { id: { $in: ids } } : {}).select("id kind name").lean()).map((user) => ({
          id: user.id, name: user.kind === "registered" ? "DormShare student" : user.name,
        }));
      },
    };
  }

  const byEmail = (users, email) => users.find((user) => fixtureKind(user) === "registered" && emailOf(user.email) === email);
  const current = (account) => Boolean(account?.credentials && account.source.id === account.identity.id &&
    emailOf(account.source.email) === account.identity.email && fixtureKind(account.source) === "registered" &&
    auth.credentials.get(account.identity.email) === account.credentials);
  return {
    persistent: false,
    async findByEmail(input) {
      const email = emailOf(input);
      const { users } = await store.load();
      return snapshot(byEmail(users, email), auth.credentials.get(email), true);
    },
    async findById(id) {
      const { users } = await store.load();
      const user = users.find((user) => user.id === id);
      return snapshot(user, auth.credentials.get(emailOf(user?.email)), true);
    },
    async create(user, credentials) {
      const { users } = await store.load();
      const email = emailOf(user.email);
      if (users.some((existing) => emailOf(existing.email) === email || existing.id === user.id)) throw duplicate();
      const registered = { ...user, email, kind: "registered" };
      users.push(registered);
      auth.credentials.set(email, credentials);
      return snapshot(registered, credentials, true);
    },
    async verify(input, code) {
      const email = emailOf(input);
      const { users } = await store.load();
      const user = byEmail(users, email);
      const credentials = auth.credentials.get(email);
      if (!user || !credentials || typeof code !== "string" || !/^\d{6}$/.test(code) || credentials.code !== code) return null;
      user.emailVerified = true;
      delete credentials.code;
      return snapshot(user, credentials, true);
    },
    async updateProfile(id, { displayName, campusArea }) {
      const { users } = await store.load();
      const user = users.find((user) => user.id === id && fixtureKind(user) === "registered");
      if (!user) return null;
      Object.assign(user, { name: displayName, displayName, campusArea });
      return snapshot(user, auth.credentials.get(emailOf(user.email)), true);
    },
    async isCurrent(account) {
      const { users } = await store.load();
      return current(account) && users.includes(account.source);
    },
    async changePassword(account, { salt, hash }) {
      if (!current(account)) return false;
      const version = account.source.authVersion ?? 0;
      if (!Number.isSafeInteger(version) || version < 0 || version >= Number.MAX_SAFE_INTEGER) return false;
      auth.credentials.set(account.identity.email, { ...account.credentials, salt, hash });
      account.source.authVersion = version + 1;
      return true;
    },
    async demoUsers() {
      const { users } = await store.load();
      return users.filter((user) => fixtureKind(user) === "demo").map(sample);
    },
    async directory(ids) {
      const { users } = await store.load();
      return users.filter((user) => !ids || ids.includes(user.id)).map((user) => ({ id: user.id, name: fixtureKind(user) === "registered" ? "DormShare student" : user.name }));
    },
  };
}
