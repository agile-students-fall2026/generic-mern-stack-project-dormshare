import { bookingSchema } from "./booking.js";
import { bookingLockSchema } from "./bookingLock.js";
import { reviewSchema } from "./review.js";
import { conversationSchema, messageSchema } from "./conversation.js";
import { counterSchema } from "./counter.js";
import { itemRequestSchema } from "./itemRequest.js";
import { userSchema } from "./user.js";
import { listingSchema } from "./listing.js";
import { notificationReadSchema } from "./notificationRead.js";
import { savedItemSchema } from "./savedItem.js";
import { quickBorrowRequestSchema } from "./quickBorrowRequest.js";
import { reportSchema } from "./report.js";
import { recoveryStateSchema, recoveryLimitSchema } from "./recovery.js";
import { verificationLimitSchema } from "./verificationLimit.js";

// Feature owners add their schemas here. Never register on the global/default
// connection or create placeholder feature models.
const definitions = {
  Counter: { schema: counterSchema, collection: "counters" },
  User: { schema: userSchema, collection: "users" },
  Listing: { schema: listingSchema, collection: "listings" },
  Report: { schema: reportSchema, collection: "reports" },
  Booking: { schema: bookingSchema, collection: "bookings" },
  QuickBorrowRequest: { schema: quickBorrowRequestSchema, collection: "quickBorrowRequests" },
  BookingLock: { schema: bookingLockSchema, collection: "bookingLocks" },
  Review: { schema: reviewSchema, collection: "reviews" },
  Conversation: { schema: conversationSchema, collection: "conversations" },
  Message: { schema: messageSchema, collection: "messages" },
  NotificationRead: { schema: notificationReadSchema, collection: "notificationReads" },
  SavedItem: { schema: savedItemSchema, collection: "savedItems" },
  ItemRequest: { schema: itemRequestSchema, collection: "itemRequests" },
  RecoveryState: { schema: recoveryStateSchema, collection: "recoveryStates" },
  RecoveryLimit: { schema: recoveryLimitSchema, collection: "recoveryLimits" },
  VerificationLimit: { schema: verificationLimitSchema, collection: "verificationLimits" },
};

export function createModels(connection) {
  return Object.fromEntries(Object.entries(definitions).map(([name, { schema, collection }]) => [
    name, connection.models[name] ?? connection.model(name, schema, collection),
  ]));
}
