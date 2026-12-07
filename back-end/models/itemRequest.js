import { Schema } from "mongoose";
import { isCalendarDate } from "../middleware/validateRequest.js";

// ItemRequest (#212), following the #197 contract. Responses are embedded references
// to the chat each responder used and the messages they sent from this request, so the
// requester's summary can ignore older messages in the same chat.
export const ITEM_REQUEST_LIMITS = Object.freeze({ itemName: 100, approximateArea: 100, details: 1000 });

const positiveId = { type: Number, min: 1, validate: Number.isSafeInteger };
const userId = { type: String, required: true, trim: true, maxlength: 100 };
const calendarDate = { type: String, required: true, validate: { validator: isCalendarDate, message: "Must be a valid YYYY-MM-DD date." } };
const isoTime = (value) => typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value) &&
  !Number.isNaN(Date.parse(value));

const responseSchema = new Schema({
  responderId: userId,
  conversationId: { ...positiveId, required: true },
  messageIds: {
    type: [{ ...positiveId, required: true }],
    validate: { validator: (ids) => ids.length > 0, message: "A response needs at least one message." },
  },
}, { _id: false });

export const itemRequestSchema = new Schema({
  id: { ...positiveId, required: true, unique: true, immutable: true },
  requesterId: { ...userId, immutable: true },
  itemName: { type: String, required: true, trim: true, maxlength: ITEM_REQUEST_LIMITS.itemName },
  neededBy: calendarDate,
  neededUntil: calendarDate,
  approximateArea: { type: String, required: true, trim: true, maxlength: ITEM_REQUEST_LIMITS.approximateArea },
  targetPrice: { type: Number, default: null, min: 0, validate: (value) => value === null || Number.isFinite(value) },
  details: { type: String, default: "", trim: true, maxlength: ITEM_REQUEST_LIMITS.details },
  status: { type: String, required: true, enum: ["open", "closed"], default: "open" },
  responses: { type: [responseSchema], default: [] },
  // Public creation time, an ISO string like the existing data. updatedAt stays private.
  createdAt: { type: String, required: true, immutable: true, validate: { validator: isoTime, message: "Must be an ISO time." } },
}, {
  id: false, bufferCommands: false,
  timestamps: { createdAt: false, updatedAt: true },
  toJSON: { transform(_document, value) {
    for (const key of ["_id", "__v", "updatedAt"]) delete value[key];
    return value;
  } },
});

itemRequestSchema.pre("validate", function () {
  if (this.neededBy && this.neededUntil && this.neededUntil <= this.neededBy) {
    this.invalidate("neededUntil", "neededUntil must be after neededBy.");
  }
  if (this.responses?.some((response) => response.responderId === this.requesterId)) {
    this.invalidate("responses", "The requester cannot respond to their own request.");
  }
});

itemRequestSchema.index({ status: 1, createdAt: -1 });
itemRequestSchema.index({ requesterId: 1, createdAt: -1 });
