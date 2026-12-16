import { Schema } from "mongoose";
import { listingCategories, listingStatuses } from "../../shared/options.mjs";

import { validUnavailableDates } from "../../shared/availability.mjs";

const unavailableRange = new Schema({
  startDate: { type: String, required: true },
  endDate: { type: String, required: true },
}, { _id: false });

export const listingSchema = new Schema({
  id: { type: Number, required: true, unique: true, min: 1, validate: Number.isSafeInteger },
  ownerId: { type: String, required: true, immutable: true },
  title: { type: String, required: true, trim: true },
  category: { type: String, required: true, enum: listingCategories },
  description: { type: String, required: true, trim: true },
  price: { type: Number, required: true, min: 0, validate: Number.isFinite },
  image: { type: String, required: true },
  rentalTerms: { type: String, required: true, trim: true },
  unavailableDates: { type: [unavailableRange], default: [], validate: {
    validator: (ranges) => validUnavailableDates(ranges.map((range) => ({ startDate: range.startDate, endDate: range.endDate }))),
    message: "Invalid unavailable date ranges.",
  } },
  status: { type: String, required: true, enum: listingStatuses, default: "draft" },
}, {
  id: false, timestamps: true, bufferCommands: false,
  toJSON: { transform(_document, value) {
    for (const key of ["_id", "__v", "createdAt", "updatedAt"]) delete value[key];
    return value;
  } },
});

listingSchema.index({ ownerId: 1, status: 1 });
listingSchema.index({ status: 1, category: 1 });
