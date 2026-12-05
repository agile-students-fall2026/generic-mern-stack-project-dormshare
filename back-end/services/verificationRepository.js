import { createHash } from "node:crypto";
import { DatabaseError } from "../database/connection.js";

const controlKey = { scope: "control", keyDigest: createHash("sha256").update("dormshare-verification-control").digest("hex") };
const publicUser = (user) => user && Object.fromEntries(["id", "email", "displayName", "campusArea", "emailVerified"].map((key) => [key, user[key]]));
const identity = ({ id, email }) => ({ id, email, kind: "registered", emailVerified: false });
const activeIdentity = (input) => ({ ...identity(input), "verification.active.digest": input.digest,
  "verification.active.expiresAt": { $gt: new Date(input.time) }, "verification.active.attempts": { $lt: 5 } });

export function createVerificationRepository({ connection, models: { User, VerificationLimit } }) {
  let initialized;
  function initialize() {
    initialized ??= VerificationLimit.updateOne(controlKey, { $setOnInsert: { revision: 0, admissions: [], jobs: [] } }, {
      upsert: true, runValidators: true,
    }).catch((error) => {
      if (error.code !== 11000) { initialized = undefined; throw error; }
    });
    return initialized;
  }

  async function transact(work) {
    await initialize();
    return connection.transaction(async (session) => {
      const control = await VerificationLimit.findOneAndUpdate(controlKey, { $inc: { revision: 1 } }, {
        session, returnDocument: "after",
      }).select("+keyDigest +times +admissions +jobs").lean();
      if (!control) throw new DatabaseError();
      control.admissions ??= [];
      const update = (filter, changes) => User.findOneAndUpdate(filter, changes, {
        session, returnDocument: "after", runValidators: true,
      });
      const context = {
        control,
        getLimit: (scope, keyDigest) => VerificationLimit.findOne({ scope, keyDigest }).session(session).select("+keyDigest +times +jobs").lean(),
        putLimit: ({ _id, __v, ...value }) => VerificationLimit.replaceOne({ scope: value.scope, keyDigest: value.keyDigest }, value, {
          session, upsert: true, runValidators: true,
        }),
        async countLimits(scope, time) {
          await VerificationLimit.deleteMany({ scope, expiresAt: { $lte: new Date(time) } }, { session });
          return VerificationLimit.countDocuments({ scope, expiresAt: { $gt: new Date(time) } }).session(session);
        },
        findUser: (email) => User.findOne({ email, kind: "registered" }).session(session)
          .select("id kind email emailVerified displayName campusArea +verification").lean(),
        async prepareUser({ id, email, revision, recentCodes }) {
          return Boolean(await update(identity({ id, email }), { $set: {
            "verification.pendingRevision": revision, "verification.recentCodes": recentCodes,
          } }).select("id").lean());
        },
        async activateUser({ id, email, revision, active }) {
          return Boolean(await update({ ...identity({ id, email }), "verification.pendingRevision": revision }, {
            $set: { "verification.active": active }, $unset: { "verification.pendingRevision": "" },
          }).select("id").lean());
        },
        clearPending: ({ id, email, revision }) => update({ ...identity({ id, email }), "verification.pendingRevision": revision }, {
          $unset: { "verification.pendingRevision": "" },
        }).select("id").lean(),
        async consumeUser(input) {
          return publicUser(await update(activeIdentity(input), {
            $set: { emailVerified: true }, $unset: { verification: "", verificationDigest: "" },
          }).select("id email displayName campusArea emailVerified").lean());
        },
        async rejectCode(input) {
          return Boolean(await update(activeIdentity(input), { $inc: { "verification.active.attempts": 1 } }).select("id").lean());
        },
      };
      const result = await work(context);
      await VerificationLimit.updateOne(controlKey, { $set: { admissions: control.admissions, jobs: control.jobs } }, { session, runValidators: true });
      return result;
    }, { readPreference: "primary", readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
  }

  return { transact };
}
