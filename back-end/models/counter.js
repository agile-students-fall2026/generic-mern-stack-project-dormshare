import { Schema } from "mongoose";

export const counterSchema = new Schema({
  _id: { type: String, required: true },
  value: {
    type: Number, required: true, min: 0, max: Number.MAX_SAFE_INTEGER,
    validate: Number.isSafeInteger,
  },
}, { versionKey: false, bufferCommands: false, autoCreate: false });
