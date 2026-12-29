// Requests board route (#114). One list of Quick Borrow and item requests for the board tabs.
// Same rules as the front-end getBoardRequests(): "mine" shows only the current user's
// requests, every other tab shows only other people's. Each request gets type "quick" or "item".
// Item requests show only the responses the current user may see (see itemRequestForViewer).
// Quick requests (#213) and item requests (#212) come from MongoDB once connected, else the mock store.
import { Router } from "express";
import { quickBorrowStore } from "../services/quickBorrow.js";
import { itemRequestForViewer, itemRequestStore } from "../services/itemRequests.js";
import { earliestToday } from "./bookings.js";

export const requestsBoardRouter = Router();

const TYPES = ["all", "quick", "item", "mine"];

requestsBoardRouter.get("/", async (request, response) => {
  const { type = "all" } = request.query;
  if (!TYPES.includes(type)) {
    return response.status(400).json({ error: `type must be one of: ${TYPES.join(", ")}.` });
  }

  const quickBorrowRequests = await (await quickBorrowStore(request.app.locals)).list();
  const today = earliestToday();
  const itemRequests = await itemRequestStore(request.app).open();
  const requests = [
    // Legacy requests without a status are open. Hide expired dates without rewriting history.
    ...quickBorrowRequests.filter((item) => (item.status ?? "open") === "open" && item.neededBy >= today)
      .map((item) => ({ ...item, type: "quick" })),
    ...itemRequests.map((item) => ({ ...itemRequestForViewer(item, request.currentUserId), type: "item" })),
  ];
  const isMine = (item) => String(item.requesterId) === String(request.currentUserId);

  response.json(
    requests
      .filter((item) => (type === "mine" ? isMine(item) : !isMine(item) && (type === "all" || item.type === type)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  );
});
