import { Router } from "express";
import { chatStore } from "../services/conversations.js";
import { itemRequestForViewer, itemRequestStore } from "../services/itemRequests.js";

export const mockDataRouter = Router();

mockDataRouter.get("/mock-data", async (request, response) => {
  const data = await request.app.locals.mockDataStore.load();
  response.set("Cache-Control", "no-store");
  const userId = request.authenticatedUserId;
  const rentals = userId ? data.rentals.filter((item) => [item.ownerId, item.borrowerId].includes(userId)) : [];
  const conversations = userId ? await chatStore(request.app).forUser(userId) : [];
  const referencedListings = new Set([...rentals, ...conversations].map((item) => item.listingId));
  const bookingIds = new Set(rentals.map((item) => item.id));
  const visibleChats = new Map(conversations.map((chat) => [chat.id, chat]));
  const itemRequests = userId ? (await itemRequestStore(request.app).all()).map((item) => {
    const visible = itemRequestForViewer(item, userId);
    return { ...visible, responses: visible.responses.filter((reply) => {
      const chat = visibleChats.get(reply.conversationId);
      return chat && reply.messageIds.every((id) => chat.messages.some((message) => message.id === id && message.senderId === reply.responderId));
    }) };
  }) : [];
  response.json({
    users: data.users.map((user) => ({ id: user.id,
      name: user.kind === "registered" || user.id.startsWith("account-") ? "DormShare student" : user.name,
      ...(user.completedRentals == null ? {} : { completedRentals: user.completedRentals }),
    })),
    listings: data.listings.filter((item) => item.status === "published" || (userId && item.ownerId === userId) || referencedListings.has(item.id)),
    rentals, conversations, itemRequests,
    reviews: data.reviews.filter((item) => bookingIds.has(item.bookingId)),
    quickBorrowRequests: userId ? data.quickBorrowRequests ?? [] : [],
  });
});
