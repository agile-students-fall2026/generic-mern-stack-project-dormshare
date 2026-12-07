import { Schema } from "mongoose";

// SavedItem (#215). One row per user and listing, identified by that pair
// (no public ID, see docs/design/197). Rows are kept when a listing is paused;
// readers hide saves of listings that are no longer published.
export const savedItemSchema = new Schema({
  userId: { type: String, required: true, trim: true, maxlength: 100, immutable: true },
  listingId: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  createdAt: { type: Date, required: true, default: Date.now, immutable: true },
}, {
  id: false, bufferCommands: false,
  toJSON: { transform(_document, value) {
    delete value._id;
    delete value.__v;
    return value;
  } },
});

savedItemSchema.index({ userId: 1, listingId: 1 }, { unique: true });
