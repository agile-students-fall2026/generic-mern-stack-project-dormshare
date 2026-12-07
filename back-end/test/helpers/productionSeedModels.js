import { counterSchema } from "../../models/counter.js";
import { userSchema } from "../../models/user.js";
import { listingSchema } from "../../models/listing.js";
import { bookingSchema } from "../../models/booking.js";
import { conversationSchema, messageSchema } from "../../models/conversation.js";
import { itemRequestSchema } from "../../models/itemRequest.js";
import { quickBorrowRequestSchema } from "../../models/quickBorrowRequest.js";
import { reviewSchema } from "../../models/review.js";
import { savedItemSchema } from "../../models/savedItem.js";
import { notificationReadSchema } from "../../models/notificationRead.js";
import { reportSchema } from "../../models/report.js";
import { seedDefinitions } from "../../seed/prepare.js";

// Actual production schemas, rebound only to this run's owned collections.
// Never register the application's unprefixed collections in Atlas seed tests.
export function productionSeedModels(connection, prefix) {
  const schemas = {
    User: userSchema, Listing: listingSchema, Booking: bookingSchema,
    Conversation: conversationSchema, Message: messageSchema,
    ItemRequest: itemRequestSchema, QuickBorrowRequest: quickBorrowRequestSchema,
    Review: reviewSchema, SavedItem: savedItemSchema,
    NotificationRead: notificationReadSchema, Report: reportSchema,
  };
  return {
    Counter: connection.model("ProductionSeedCounter", counterSchema.clone(), `${prefix}_counters`),
    ...Object.fromEntries(seedDefinitions.map(({ model, collection }) => [
      model, connection.model(`ProductionSeed${model}`, schemas[model].clone(), `${prefix}_${collection}`),
    ])),
  };
}
