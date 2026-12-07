import { createHash } from "node:crypto";
import { DatabaseError } from "../database/connection.js";

const controlKey = { scope: "control", keyDigest: createHash("sha256").update("dormshare-recovery-control").digest("hex") };
const limitFields = "+keyDigest +times +requestRevision +recentCodes +admissions +jobs";
const stateFields = "+addressDigest +requestRevision +active +recentCodes";
const record = ({ _id, __v, ...value }) => value;

export function createRecoveryRepository({ connection, RecoveryState, RecoveryLimit, accounts }) {
  let initialized;
  function initialize() {
    initialized ??= RecoveryLimit.updateOne(controlKey, {
      $setOnInsert: { revision: 0, admissions: [], jobs: [] },
    }, { upsert: true, runValidators: true }).catch((error) => {
      if (error.code !== 11000) { initialized = undefined; throw error; }
    });
    return initialized;
  }

  async function transact(work) {
    await initialize();
    return connection.transaction(async (session) => {
      // Every transition writes this row first. Short transactions then serialize
      // exact capacity checks and state changes across backend processes.
      const control = await RecoveryLimit.findOneAndUpdate(controlKey, {
        $inc: { revision: 1 },
      }, { session, returnDocument: "after" }).select(limitFields).lean();
      if (!control) throw new DatabaseError();
      const context = {
        control,
        getLimit: (scope, keyDigest) => RecoveryLimit.findOne({ scope, keyDigest }).session(session).select(limitFields).lean(),
        putLimit: (value) => RecoveryLimit.replaceOne({ scope: value.scope, keyDigest: value.keyDigest }, record(value), {
          session, upsert: true, runValidators: true,
        }),
        async countLimits(scope, time) {
          await RecoveryLimit.deleteMany({ scope, expiresAt: { $lte: new Date(time) } }, { session });
          return RecoveryLimit.countDocuments({ scope, expiresAt: { $gt: new Date(time) } }).session(session);
        },
        getState: (userId) => RecoveryState.findOne({ userId }).session(session).select(stateFields).lean(),
        getGrant: (digest) => RecoveryState.findOne({ "active.kind": "grant", "active.digest": digest }).session(session).select(stateFields).lean(),
        putState: (value) => RecoveryState.replaceOne({ userId: value.userId }, record(value), {
          session, upsert: true, runValidators: true,
        }),
        deleteState: (userId) => RecoveryState.deleteOne({ userId }, { session }),
        guardCredentials: (snapshot) => accounts.guardCredentials(snapshot, { session }),
        changePassword: (snapshot, credentials) => accounts.changePassword(snapshot, credentials, { session }),
      };
      const outcome = await work(context);
      await RecoveryLimit.updateOne(controlKey, {
        $set: { admissions: control.admissions, jobs: control.jobs },
      }, { session, runValidators: true });
      return outcome;
    }, { readPreference: "primary", readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
  }

  return { transact };
}
