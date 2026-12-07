import { Schema } from "mongoose";
import { reportReasons } from "../../shared/options.mjs";
import { isPositiveId } from "../middleware/validateRequest.js";

export const maxDescriptionLength = 2000;

export const isImageName = (value) =>
  typeof value === "string" && value.length <= 255 &&
  ![".", ".."].includes(value) &&
  !/[\\/<>\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/.test(value);

const reference = { type: Number, min: 1, validate: isPositiveId };

export function reportJSON(_document, value) {
  for (const key of ["_id", "__v"]) delete value[key];
  for (const key of ["rentalId", "conversationId", "listingId"]) {
    value[key] = value[key] == null ? "" : String(value[key]);
  }
  return value;
}

export const reportSchema = new Schema({
  id: {
    type: String, required: true, unique: true, immutable: true,
    validate: (value) => /^DS-[1-9]\d*$/.test(value) &&
      isPositiveId(Number(value.slice(3))),
  },
  reporterId: { type: String, required: true, immutable: true },
  rentalId: { ...reference },
  conversationId: { ...reference },
  listingId: { ...reference },
  reason: { type: String, required: true, enum: reportReasons },
  description: {
    type: String, required: true, trim: true,
    maxlength: maxDescriptionLength,
  },
  imageName: {
    type: String, default: "", trim: true, validate: isImageName,
  },
  status: {
    type: String, required: true,
    enum: ["awaiting moderator review"],
    default: "awaiting moderator review",
  },
  createdAt: {
    type: String, required: true, immutable: true,
    validate: (value) => Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().replace(".000Z", "Z") ===
        value.replace(".000Z", "Z"),
  },
}, {
  id: false,
  bufferCommands: false,
  toJSON: { transform: reportJSON },
});

reportSchema.index({ reporterId: 1, createdAt: -1 });
