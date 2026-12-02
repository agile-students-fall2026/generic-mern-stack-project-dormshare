import { Schema } from "mongoose";
import { rentalStatuses } from "../../shared/options.mjs";
import { isCalendarDate } from "../middleware/validateRequest.js";

// Booking (#207). One model for regular requests and accepted chat offers.
// Public IDs and references keep their existing types: numeric booking/listing
// IDs, string user IDs and YYYY-MM-DD calendar dates (see docs/design/197).
const positiveId = { type: Number, min: 1, validate: Number.isSafeInteger };
const money = { type: Number, min: 0, validate: Number.isFinite };
const calendarDate = { type: String, validate: { validator: isCalendarDate, message: "Must be a valid YYYY-MM-DD date." } };

const handoffCheck = new Schema({
  condition: { type: String, required: true },
  accessoriesComplete: { type: Boolean, required: true },
  notes: { type: String, default: "" },
  confirmedBy: { type: String, required: true },
  confirmedAt: { type: String, required: true },
}, { _id: false });

export const bookingSchema = new Schema({
  id: { ...positiveId, required: true, unique: true, immutable: true },
  listingId: { ...positiveId, required: true, immutable: true },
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
  extensionSequence: { type: Number, min: 0, validate: Number.isSafeInteger },
  extensionRequest: {
    type: new Schema({
      newEndDate: { ...calendarDate, required: true },
      status: { type: String, required: true, enum: ["pending", "approved", "declined"] },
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
});

bookingSchema.index({ ownerId: 1, status: 1 });
bookingSchema.index({ borrowerId: 1, status: 1 });
// Overlap checks look up a listing's bookings by status (double-booking guard).
bookingSchema.index({ listingId: 1, status: 1 });
bookingSchema.index({ sourceOfferId: 1 }, { unique: true, partialFilterExpression: { sourceOfferId: { $type: "number" } } });
