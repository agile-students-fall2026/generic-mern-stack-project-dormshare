import { Schema } from "mongoose";
import { itemConditions, rentalStatuses } from "../../shared/options.mjs";
import { isCalendarDate } from "../middleware/validateRequest.js";

// Booking (#207). One model for regular requests and accepted chat offers.
// Public IDs and references keep their existing types: numeric booking/listing
// IDs, string user IDs and YYYY-MM-DD calendar dates (see docs/design/197).
const positiveId = { type: Number, min: 1, validate: Number.isSafeInteger };
const money = { type: Number, min: 0, validate: Number.isFinite };
const calendarDate = { type: String, validate: { validator: isCalendarDate, message: "Must be a valid YYYY-MM-DD date." } };

// Pickup and return records (#209). Notes are capped like other free text.
export const HANDOFF_NOTES_LIMIT = 1000;
const isIsoTime = (value) => typeof value === "string" && !Number.isNaN(Date.parse(value)) &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value);
const handoffCheck = new Schema({
  condition: { type: String, required: true, enum: itemConditions },
  accessoriesComplete: { type: Boolean, required: true },
  notes: { type: String, default: "", maxlength: HANDOFF_NOTES_LIMIT },
  confirmedBy: { type: String, required: true },
  confirmedAt: { type: String, required: true, validate: { validator: isIsoTime, message: "Must be an ISO time." } },
}, { _id: false });

export const bookingSchema = new Schema({
  id: { ...positiveId, required: true, unique: true, immutable: true },
  listingId: { ...positiveId, required: true, immutable: true },
  listingTitle: { type: String, trim: true },
  listingDeleted: { type: Boolean },
  ownerId: { type: String, required: true, immutable: true },
  borrowerId: { type: String, required: true, immutable: true },
  startDate: { ...calendarDate, required: true },
  endDate: { ...calendarDate, required: true },
  status: { type: String, required: true, enum: rentalStatuses, default: "requested" },
  terms: {
    type: new Schema({
      pricePerDay: { ...money, required: true },
      rentalTerms: { type: String, default: "" },
      message: { type: String, default: "" },
    }, { _id: false }),
    required: true,
  },
  totalPrice: { ...money, required: true },
  createdAt: { ...calendarDate, required: true, immutable: true },
  // Time of the current notification-producing booking action.
  notificationEventAt: { type: String, validate: isIsoTime },
  extensionSequence: { type: Number, min: 0, validate: Number.isSafeInteger },
  extensionRequest: {
    type: new Schema({
      newEndDate: { ...calendarDate, required: true },
      status: { type: String, required: true, enum: ["pending", "approved", "declined", "cancelled"] },
      // Recorded once when this extension request is answered.
      resolvedAt: { type: String, validate: isIsoTime },
    }, { _id: false }),
    default: null,
  },
  pickupCheck: { type: handoffCheck, default: undefined },
  returnCheck: { type: handoffCheck, default: undefined },
  // Private: the chat offer this booking came from (#211). Never serialized.
  sourceOfferId: { ...positiveId },
}, {
  id: false, bufferCommands: false,
  // createdAt stays the public YYYY-MM-DD field; updatedAt is private.
  timestamps: { createdAt: false, updatedAt: true },
  toJSON: { transform(_document, value) {
    for (const key of ["_id", "__v", "updatedAt", "sourceOfferId"]) delete value[key];
    return value;
  } },
});

bookingSchema.pre("validate", function () {
  if (this.startDate && this.endDate && this.endDate <= this.startDate) {
    this.invalidate("endDate", "endDate must be after startDate.");
  }
  if (this.ownerId && this.ownerId === this.borrowerId) {
    this.invalidate("borrowerId", "The borrower cannot own the listing.");
  }
  // Pickup is confirmed by the borrower and the return by the owner (#209).
  if (this.pickupCheck?.confirmedBy && this.pickupCheck.confirmedBy !== this.borrowerId) {
    this.invalidate("pickupCheck.confirmedBy", "Pickup is confirmed by the borrower.");
  }
  if (this.returnCheck?.confirmedBy && this.returnCheck.confirmedBy !== this.ownerId) {
    this.invalidate("returnCheck.confirmedBy", "The return is confirmed by the owner.");
  }
  if (this.returnCheck && !this.pickupCheck) this.invalidate("returnCheck", "A return needs a pickup first.");
});

bookingSchema.index({ ownerId: 1, status: 1 });
bookingSchema.index({ borrowerId: 1, status: 1 });
// Overlap checks look up a listing's bookings by status (double-booking guard).
bookingSchema.index({ listingId: 1, status: 1 });
bookingSchema.index({ sourceOfferId: 1 }, { unique: true, partialFilterExpression: { sourceOfferId: { $type: "number" } } });
