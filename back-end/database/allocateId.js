import { DatabaseError } from "./connection.js";

export const sequences = Object.freeze({
  listing: "listings", booking: "bookings", conversation: "conversations",
  message: "messages", review: "reviews", itemRequest: "itemRequests",
  quickBorrowRequest: "quickBorrowRequests", report: "reports",
});

function checkSequence(sequence) {
  if (!Object.hasOwn(sequences, sequence)) throw new TypeError("Unknown ID sequence.");
}

// Seeds and startup only advance the high-water mark. Retry the first-writer
// race outside transactions; the upsert filter uses the unique _id index.
export async function reserveIds(Counter, sequence, minimum) {
  checkSequence(sequence);
  if (!Number.isSafeInteger(minimum) || minimum < 0) throw new TypeError("Invalid ID reservation.");
  const update = () => Counter.updateOne({ _id: sequence }, { $max: { value: minimum } }, { upsert: true });
  try {
    await update();
  } catch (error) {
    if (error.code !== 11000) throw error;
    await update();
  }
}

// Report IDs need numeric suffix ordering, not lexicographic ordering.
export async function initializeCounters(connection, Counter) {
  for (const [sequence, collection] of Object.entries(sequences)) {
    const pipeline = sequence === "report" ? [
      { $match: { id: { $regex: "^DS-[1-9][0-9]*$" } } },
      { $project: { value: { $convert: {
        input: { $substrBytes: ["$id", 3, { $subtract: [{ $strLenBytes: "$id" }, 3] }] },
        to: "double", onError: null, onNull: null,
      } } } },
      { $group: { _id: null, value: { $max: "$value" } } },
    ] : [
      { $match: { id: { $type: "number" } } },
      { $group: { _id: null, value: { $max: "$id" } } },
    ];
    const [stored] = await connection.collection(collection).aggregate(pipeline).toArray();
    const minimum = Math.max(sequence === "report" ? 100 : 0, stored?.value ?? 0);
    if (!Number.isSafeInteger(minimum)) throw new DatabaseError("Stored IDs exceed the supported safe-integer range.");
    await reserveIds(Counter, sequence, minimum);
  }
}

export function createIdAllocator(Counter) {
  return async function allocateId(sequence, { session } = {}) {
    checkSequence(sequence);
    // Initialized at startup: never upsert inside a feature transaction.
    const counter = await Counter.findOneAndUpdate(
      { _id: sequence, value: { $gte: 0, $lt: Number.MAX_SAFE_INTEGER } },
      { $inc: { value: 1 } },
      { returnDocument: "after", ...(session ? { session } : {}) },
    );
    if (!Number.isSafeInteger(counter?.value) || counter.value < 1) {
      throw new DatabaseError("ID sequence is uninitialized or exhausted.");
    }
    return counter.value;
  };
}
