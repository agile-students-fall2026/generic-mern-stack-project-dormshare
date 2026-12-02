import { bookingSchema } from "./booking.js";
import { counterSchema } from "./counter.js";
import { userSchema } from "./user.js";

// Feature owners add their schemas here. Never register on the global/default
// connection or create placeholder feature models.
const definitions = {
  Counter: { schema: counterSchema, collection: "counters" },
  User: { schema: userSchema, collection: "users" },
  Booking: { schema: bookingSchema, collection: "bookings" },
};

export function createModels(connection) {
  return Object.fromEntries(Object.entries(definitions).map(([name, { schema, collection }]) => [
    name, connection.models[name] ?? connection.model(name, schema, collection),
  ]));
}
