import { Schema } from "mongoose";

// NotificationRead (#217). Notifications themselves are derived from bookings,
// reviews and messages (routes/notifications.js); only the per-user read marker
// is stored. One row per user and notification key, identified by that pair
// (no public ID, see docs/design/197). "Unread" deletes the row.
export const notificationReadSchema = new Schema({
  userId: { type: String, required: true, trim: true, maxlength: 100, immutable: true },
  // The derived event key, such as "rental-7-confirmed" or "message-3-12".
  notificationId: { type: String, required: true, trim: true, maxlength: 200, immutable: true },
  readAt: { type: Date, required: true, default: Date.now, immutable: true },
}, {
  id: false, bufferCommands: false,
  toJSON: { transform(_document, value) {
    delete value._id;
    delete value.__v;
    return value;
  } },
});

notificationReadSchema.index({ userId: 1, notificationId: 1 }, { unique: true });
