import { Schema } from "mongoose";
import { isCalendarDate } from "../middleware/validateRequest.js";

// Longest message text; the routes check the same limit first (services/conversations.js).
const MAX_TEXT = 1000;

// Conversation and Message (#210), following the #197 contract. Messages live in
// their own collection so a long chat doesn't grow one document forever; the API
// still returns each conversation with its `messages` array, ordered by message ID.
const positiveId = { type: Number, min: 1, validate: Number.isSafeInteger };
const userId = { type: String, required: true, trim: true, maxlength: 100 };
const calendarDate = { type: String, validate: { validator: isCalendarDate, message: "Must be a valid YYYY-MM-DD date." } };
// ISO time with a zone, like the existing data ("2026-11-01T09:00:00Z") and new messages.
const isoTime = (value) => typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value) &&
  !Number.isNaN(Date.parse(value));
const isOffer = function () { return this.type === "offer"; };

// Private key for one chat per pair of students per listing, whichever of them starts it.
export const participantKey = (ids) => JSON.stringify([...ids].map(String).sort());

const hide = (...keys) => ({ transform(_document, value) {
  for (const key of ["_id", "__v", ...keys]) delete value[key];
  return value;
} });

export const conversationSchema = new Schema({
  id: { ...positiveId, required: true, unique: true, immutable: true },
  // null identifies a direct chat. The existing unique compound index also
  // enforces one direct chat per pair; no index drop or data rewrite is needed.
  listingId: { ...positiveId, validate: (value) => value == null || Number.isSafeInteger(value), default: null, immutable: true },
  participantIds: {
    type: [userId], required: true, immutable: true,
    validate: { validator: (ids) => ids.length === 2 && ids[0] !== ids[1], message: "A conversation needs two different students." },
  },
  participantKey: { type: String, required: true, immutable: true },
}, { id: false, timestamps: true, bufferCommands: false, toJSON: hide("participantKey", "createdAt", "updatedAt") });

conversationSchema.pre("validate", function () {
  if (Array.isArray(this.participantIds) && this.participantIds.length === 2) {
    this.participantKey = participantKey(this.participantIds);
  }
});

conversationSchema.index({ listingId: 1, participantKey: 1 }, { unique: true });
conversationSchema.index({ participantIds: 1, updatedAt: -1 });

export const messageSchema = new Schema({
  id: { ...positiveId, required: true, unique: true, immutable: true },
  conversationId: { ...positiveId, required: true, immutable: true },
  senderId: { ...userId, immutable: true },
  type: { type: String, required: true, enum: ["text", "offer"], immutable: true },
  text: { type: String, trim: true, maxlength: MAX_TEXT, required: function () { return this.type === "text"; } },
  // Embedded references have no independent version field. With strict:"throw",
  // an inherited __v makes Mongoose's transaction reset throw on rollback/retry
  // and mask the original domain error or transient transaction label.
  reference: { type: new Schema({
    type: { type: String, enum: ["listing", "quick", "item"], required: true },
    id: { ...positiveId, required: true },
  }, { _id: false, versionKey: false, strict: "throw" }), immutable: true },
  totalPrice: { type: Number, min: 0, validate: Number.isFinite, required: isOffer },
  startDate: { ...calendarDate, required: isOffer },
  endDate: { ...calendarDate, required: isOffer },
  status: { type: String, enum: ["pending", "countered", "accepted", "declined"], required: isOffer },
  bookingId: { ...positiveId },
  // A counter offer can confirm this exact pending date request in place.
  sourceRequestId: { ...positiveId, immutable: true },
  sentAt: { type: String, required: true, immutable: true, validate: { validator: isoTime, message: "Must be an ISO time." } },
}, { id: false, bufferCommands: false, toJSON: hide("conversationId") });

messageSchema.pre("validate", function () {
  if (this.type === "text") {
    for (const key of ["totalPrice", "startDate", "endDate", "status", "bookingId", "sourceRequestId"]) {
      if (this.get(key) != null) this.invalidate(key, "Text messages cannot have offer fields.");
    }
  } else if (this.type === "offer") {
    if (this.text != null) this.invalidate("text", "Offers cannot have message text.");
    if (this.startDate && this.endDate && this.endDate <= this.startDate) {
      this.invalidate("endDate", "endDate must be after startDate.");
    }
  }
});

messageSchema.index({ conversationId: 1, id: 1 });
