import { Schema } from "mongoose";
import { isCalendarDate } from "../middleware/validateRequest.js";

// Review (#216). One review per participant per completed booking, enforced by the
// unique { bookingId, reviewerId } index. IDs, references and dates keep the
// existing API types (see docs/design/197).
export const REVIEW_COMMENT_LIMIT = 500;

const positiveId = { type: Number, min: 1, validate: Number.isSafeInteger };
const rating = { type: Number, required: true, min: 1, max: 5, validate: Number.isInteger };

export const reviewSchema = new Schema({
  id: { ...positiveId, required: true, unique: true, immutable: true },
  bookingId: { ...positiveId, required: true, immutable: true },
  reviewerId: { type: String, required: true, immutable: true },
  reviewedUserId: { type: String, required: true, immutable: true },
  communicationRating: rating,
  itemCareRating: rating,
  overallRating: rating,
  comment: { type: String, default: "", trim: true, maxlength: REVIEW_COMMENT_LIMIT },
  createdAt: {
    type: String, required: true, immutable: true,
    validate: { validator: isCalendarDate, message: "Must be a valid YYYY-MM-DD date." },
  },
}, {
  id: false, bufferCommands: false,
  toJSON: { transform(_document, value) {
    delete value._id;
    delete value.__v;
    return value;
  } },
});

reviewSchema.pre("validate", function () {
  if (this.reviewerId && this.reviewerId === this.reviewedUserId) {
    this.invalidate("reviewedUserId", "A review is about the other participant.");
  }
});

// The database guarantees one review per participant per booking.
reviewSchema.index({ bookingId: 1, reviewerId: 1 }, { unique: true });
// Reputation lists a user's received reviews newest first.
reviewSchema.index({ reviewedUserId: 1, id: -1 });
