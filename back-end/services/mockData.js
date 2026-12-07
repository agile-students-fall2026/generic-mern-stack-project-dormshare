import { validateMockData } from "../../shared/validateMockData.mjs";

// In-memory data for running the routes without MongoDB, which only the unit tests
// do. The running server reads everything from MongoDB, and sample data is loaded
// with the seed script (npm run db:seed, #199). Nothing is fetched from Mockaroo at
// runtime anymore (#219).
export const emptyData = () => ({
  users: [], listings: [], rentals: [], conversations: [], reviews: [], itemRequests: [], quickBorrowRequests: [],
});

// Checks the data once, then shares the same object with every route, so a change
// made by one request is seen by the next, like the old cached Mockaroo data.
export function createMemoryStore(data = emptyData()) {
  validateMockData(data);
  const shared = { ...data, quickBorrowRequests: data.quickBorrowRequests ?? [] };
  return { load: async () => shared };
}
