import { bookingSchema } from "./booking.js";
import { counterSchema } from "./counter.js";
import { userSchema } from "./user.js";
import { listingSchema } from "./listing.js";
import { quickBorrowRequestSchema } from "./quickBorrowRequest.js";
import { recoveryStateSchema, recoveryLimitSchema } from "./recovery.js";

// Feature owners add their schemas here. Never register on the global/default
// connection or create placeholder feature models.
const definitions = {
  Counter: { schema: counterSchema, collection: "counters" },
  User: { schema: userSchema, collection: "users" },
  Listing: { schema: listingSchema, collection: "listings" },
  Booking: { schema: bookingSchema, collection: "bookings" },
  QuickBorrowRequest: { schema: quickBorrowRequestSchema, collection: "quickBorrowRequests" },
  RecoveryState: { schema: recoveryStateSchema, collection: "recoveryStates" },
  RecoveryLimit: { schema: recoveryLimitSchema, collection: "recoveryLimits" },
};

export function createModels(connection) {
  return Object.fromEntries(Object.entries(definitions).map(([name, { schema, collection }]) => [
    name, connection.models[name] ?? connection.model(name, schema, collection),
  ]));
}