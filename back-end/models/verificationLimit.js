import { Schema } from "mongoose";

const integer = () => ({ type: Number, required: true, min: 0, max: Number.MAX_SAFE_INTEGER, validate: Number.isSafeInteger });
const bounded = (values) => Array.isArray(values) && values.length <= 20;
const lease = new Schema({
  id: { type: String, required: true, match: /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i },
  expiresAt: integer(),
}, { _id: false, id: false, strict: "throw" });

export const verificationLimitSchema = new Schema({
  scope: { type: String, required: true, enum: ["request-ip", "request-address", "verify-ip", "control"] },
  keyDigest: { type: String, required: true, select: false, match: /^[a-f0-9]{64}$/ },
  times: { type: [integer()], default: [], select: false, validate: bounded },
  expiresAt: { type: Date, required() { return this.scope !== "control"; } },
  revision: { ...integer(), default: 0 },
  admissions: { type: [integer()], default: [], select: false, validate: bounded },
  jobs: { type: [lease], default: [], select: false, validate: bounded },
}, { id: false, bufferCommands: false, strict: "throw", toJSON: { transform() { return {}; } } });

verificationLimitSchema.index({ scope: 1, keyDigest: 1 }, { unique: true });
verificationLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
verificationLimitSchema.index({ scope: 1, expiresAt: 1 });
