// Requests board route (#114). One list of Quick Borrow and item requests for the board tabs.
// Same rules as the front-end getBoardRequests(): "mine" shows only the current user's
// requests, every other tab shows only other people's. Each request gets type "quick" or "item".
// Item requests show only the responses the current user may see (see itemRequestForViewer).
// #213: quick requests come from the persisted store; item requests stay on the mock store until #212.
import { Router } from "express";
import { quickBorrowStore } from "../services/quickBorrow.js";
import { getOpenItemRequests, itemRequestForViewer } from "../services/itemRequests.js";

export const requestsBoardRouter = Router();

const TYPES = ["all", "quick", "item", "mine"];

requestsBoardRouter.get("/", async (request, response) => {
  const { type = "all" } = request.query;
  if (!TYPES.includes(type)) {
    return response.status(400).json({ error: `type must be one of: ${TYPES.join(", ")}.` });
  }

  const data = await request.app.locals.mockDataStore.load();
  const quickBorrowRequests = await (await quickBorrowStore(request.app.locals)).list();
  const requests = [
    ...quickBorrowRequests.map((item) => ({ ...item, type: "quick" })),
    ...getOpenItemRequests(data).map((item) => ({ ...itemRequestForViewer(item, request.currentUserId), type: "item" })),
  ];
  const isMine = (item) => String(item.requesterId) === String(request.currentUserId);

  response.json(
    requests
      .filter((item) => (type === "mine" ? isMine(item) : !isMine(item) && (type === "all" || item.type === type)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  );
});
