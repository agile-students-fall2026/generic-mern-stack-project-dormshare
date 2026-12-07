// Shared bootstrap for pages that still read from the frontend's in-memory cache.
// #219 removes it step by step: each feature that has moved to MongoDB is read from
// its model here, and only records the current user may see are sent. Features that
// haven't moved yet still come from the shared mock data store.
import { Router } from "express";
import { chatStore } from "../services/conversations.js";
import { itemRequestForViewer, itemRequestStore } from "../services/itemRequests.js";

export const mockDataRouter = Router();

const sameId = (a, b) => String(a) === String(b);
const plain = (documents) => documents.map((document) => document.toJSON());

// The current user's bookings, as owner or borrower (#207, #211).
async function rentalsFor(app, userId, data) {
  if (!userId) return [];
  const Booking = app.locals.database?.models?.Booking;
  if (Booking) return plain(await Booking.find({ $or: [{ ownerId: userId }, { borrowerId: userId }] }).sort({ id: 1 }));
  return data.rentals.filter((item) => [item.ownerId, item.borrowerId].includes(userId));
}

// Published listings, the user's own, and any other listing one of their bookings
// or chats is about, so those pages can still show its title (#205).
async function listingsFor(app, userId, referenced, data) {
  const Listing = app.locals.database?.models?.Listing;
  if (Listing) {
    const visible = [{ status: "published" }];
    if (userId) visible.push({ ownerId: userId });
    if (referenced.size) visible.push({ id: { $in: [...referenced] } });
    return plain(await Listing.find({ $or: visible }).sort({ id: 1 }));
  }
  return data.listings.filter((item) =>
    item.status === "published" || (userId && item.ownerId === userId) || referenced.has(item.id));
}

// A review belongs with a completed booking between the same two students. Reviews
// still live in the shared store (#216) while bookings may come from MongoDB, so
// anything that doesn't line up with the bookings sent here is left out.
const matchesBooking = (review, bookings) => {
  const booking = bookings.get(review.bookingId);
  const participants = [booking?.ownerId, booking?.borrowerId];
  return booking?.status === "completed" &&
    participants.includes(review.reviewerId) && participants.includes(review.reviewedUserId);
};

mockDataRouter.get("/mock-data", async (request, response) => {
  const { app } = request;
  const data = await app.locals.mockDataStore.load();
  response.set("Cache-Control", "no-store");
  const userId = request.authenticatedUserId;

  const [bookings, conversations] = await Promise.all([
    rentalsFor(app, userId, data),
    userId ? chatStore(app).forUser(userId) : [],
  ]);
  const referencedListings = new Set([...bookings, ...conversations].map((item) => item.listingId));
  const listings = await listingsFor(app, userId, referencedListings, data);
  // A booking whose listing is missing would make the whole bootstrap invalid.
  const listingOwners = new Map(listings.map((listing) => [listing.id, listing.ownerId]));
  const rentals = bookings.filter((rental) => sameId(listingOwners.get(rental.listingId), rental.ownerId));
  const rentalsById = new Map(rentals.map((rental) => [rental.id, rental]));

  // Only the user's own item requests and the ones they responded to (#212). The
  // board and request pages load other requests from their own APIs.
  const visibleChats = new Map(conversations.map((chat) => [chat.id, chat]));
  const itemRequests = userId ? (await itemRequestStore(app).visibleTo(userId)).map((item) => {
    const visible = itemRequestForViewer(item, userId);
    return { ...visible, responses: visible.responses.filter((reply) => {
      const chat = visibleChats.get(reply.conversationId);
      return chat && reply.messageIds.every((id) => chat.messages.some((message) => message.id === id && message.senderId === reply.responderId));
    }) };
  }) : [];

  // Public names only. With persisted accounts (#201) the directory comes from the
  // users collection, not the Mockaroo sample users.
  const { accounts } = app.locals;
  const directory = accounts.persistent ? await accounts.directory() : data.users;

  // Quick Borrow requests are no longer sent: the board loads them from MongoDB
  // through /api/requests-board (#213), and no page reads them from here.
  response.json({
    users: directory.map((user) => ({ id: user.id,
      name: user.kind === "registered" || user.id.startsWith("account-") ? "DormShare student" : user.name,
      ...(user.completedRentals == null ? {} : { completedRentals: user.completedRentals }),
    })),
    listings, rentals, conversations, itemRequests,
    reviews: data.reviews.filter((review) => matchesBooking(review, rentalsById)),
  });
});
