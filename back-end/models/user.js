import { Schema } from "mongoose";

const registered = function () { return this.kind === "registered"; };
const privateFields = ["salt", "passwordHash", "verificationDigest", "recoveryFence"];
const hashLength = (value) => typeof value.length === "function" ? value.length() : value.length;

export const userSchema = new Schema({
  id: { type: String, required: true, unique: true, trim: true, maxlength: 100 },
  kind: { type: String, required: true, enum: ["registered", "demo"] },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  displayName: { type: String, required: true, trim: true, maxlength: 80 },
  campusArea: { type: String, default: "", trim: true, maxlength: 80 },
  email: { type: String, required: registered, trim: true, lowercase: true, match: /^[^\s@]+@nyu\.edu$/ },
  emailVerified: { type: Boolean, required: true, default: false },
  authVersion: { type: Number, required: true, default: 0, min: 0, max: Number.MAX_SAFE_INTEGER, validate: Number.isSafeInteger },
  salt: { type: String, required: registered, select: false, match: /^[a-f0-9]{32}$/ },
  passwordHash: { type: Buffer, required: registered, select: false, validate: (value) => !value || hashLength(value) === 32 },
  verificationDigest: { type: String, select: false, match: /^[a-f0-9]{64}$/ },
  recoveryFence: { type: String, select: false, match: /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i },
}, {
  id: false, timestamps: true, bufferCommands: false,
  toJSON: { transform(_document, value) {
    for (const key of [...privateFields, "_id", "__v"]) delete value[key];
    return value;
  } },
});

userSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: "string" } } });
userSchema.pre("validate", function () {
  if (this.kind !== "demo") return;
  for (const key of ["email", ...privateFields]) {
    if (this.get(key) != null) this.invalidate(key, "Sample accounts cannot contain credentials.");
  }
  if (this.emailVerified) this.invalidate("emailVerified", "Sample accounts cannot be verified.");
});
