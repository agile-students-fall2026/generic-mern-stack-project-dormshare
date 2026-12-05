import { Schema } from "mongoose";

// One document per listing (#208). Every change that makes a booking hold dates
// (confirming a request, approving an extension) bumps its listing's document
// inside a transaction, so two such changes for the same listing can't run at
// the same time: MongoDB aborts and retries one of them, which then sees the
// other's result. Internal only; never returned by the API.
export const bookingLockSchema = new Schema({
  _id: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  version: { type: Number, required: true, min: 0, default: 0 },
}, { versionKey: false, bufferCommands: false, autoCreate: true });
