import { Schema } from "mongoose";

const digestPattern = /^[a-f0-9]{64}$/;
const uuidPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const integer = () => ({ type: Number, required: true, min: 0,
  max: Number.MAX_SAFE_INTEGER, validate: Number.isSafeInteger });
const bounded = (length) => (values) => Array.isArray(values) && values.length <= length;
const nestedOptions = { _id: false, id: false, strict: "throw" };
const privateOptions = { id: false, bufferCommands: false, strict: "throw",
  toJSON: { transform() { return {}; } } };

const recentCodeSchema = new Schema({
  digest: { type: String, required: true, match: digestPattern },
  requestedAt: integer(),
}, nestedOptions);

const activeSchema = new Schema({
  kind: { type: String, required: true, enum: ["code", "grant"] },
  digest: { type: String, required: true, match: digestPattern },
  expiresAt: { type: Date, required: true },
  attempts: { ...integer(), max: 5 },
  authVersion: integer(),
  salt: { type: String, required: true, match: /^[a-f0-9]{32}$/ },
}, nestedOptions);

export const recoveryStateSchema = new Schema({
  userId: { type: String, required: true, unique: true, maxlength: 100 },
  addressDigest: { type: String, required: true, select: false, match: digestPattern },
  requestRevision: { type: String, select: false, match: uuidPattern },
  active: { type: activeSchema, select: false },
  recentCodes: { type: [recentCodeSchema], select: false, default: [], validate: bounded(10) },
  expiresAt: { type: Date, required: true },
}, privateOptions);

recoveryStateSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
recoveryStateSchema.index({ "active.digest": 1 }, {
  unique: true, partialFilterExpression: { "active.kind": "grant" },
});
recoveryStateSchema.index({ addressDigest: 1 });

const jobSchema = new Schema({
  id: { type: String, required: true, match: uuidPattern },
  expiresAt: integer(),
}, nestedOptions);

export const recoveryLimitSchema = new Schema({
  scope: { type: String, required: true, enum: ["request-ip", "request-address", "verify-ip", "control"] },
  keyDigest: { type: String, required: true, select: false, match: digestPattern },
  times: { type: [integer()], select: false, default: [], validate: bounded(20) },
  requestRevision: { type: String, select: false, match: uuidPattern },
  recentCodes: { type: [recentCodeSchema], select: false, default: [], validate: bounded(10) },
  expiresAt: { type: Date, required() { return this.scope !== "control"; } },
  revision: { ...integer(), default: 0 },
  admissions: { type: [integer()], select: false, default: [], validate: bounded(20) },
  jobs: { type: [jobSchema], select: false, default: [], validate: bounded(20) },
}, privateOptions);

recoveryLimitSchema.index({ scope: 1, keyDigest: 1 }, { unique: true });
recoveryLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
recoveryLimitSchema.index({ scope: 1, expiresAt: 1 });
