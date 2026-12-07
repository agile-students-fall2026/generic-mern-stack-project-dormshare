import { Schema } from "mongoose";
import { isCalendarDate } from "../middleware/validateRequest.js";

// QuickBorrowRequest (#213). Public numeric ID from the quickBorrowRequest
// counter, string requester ID, YYYY-MM-DD neededBy (see docs/design/197).
const text = { type: String, trim: true };

export const quickBorrowRequestSchema = new Schema({
  id: { type: Number, min: 1, validate: Number.isSafeInteger, required: true, unique: true, immutable: true },
  requesterId: { type: String, required: true, immutable: true },
  itemName: { ...text, required: true },
  neededBy: { type: String, required: true, validate: { validator: isCalendarDate, message: "Must be a valid YYYY-MM-DD date." } },
  neededTime: { type: String, default: "" },
  borrowDuration: { ...text, required: true },
  approximateArea: { ...text, required: true },
  details: { ...text, required: true },
  status: { type: String, enum: ["open"], default: "open" },
  // Public ISO timestamp, kept as the existing API field.
  createdAt: { type: String, required: true, immutable: true },
}, {
  id: false, bufferCommands: false,
  toJSON: { transform(_document, value) {
    delete value._id;
    delete value.__v;
    return value;
  } },
});

quickBorrowRequestSchema.index({ requesterId: 1, createdAt: -1 });
quickBorrowRequestSchema.index({ createdAt: -1 });
