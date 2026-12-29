// Quick Borrow routes (#114, #213). Requests are stored in MongoDB when the shared
// database registers the QuickBorrowRequest model, else in the mock data store (#88).
//
// A Quick Borrow request looks like:
//   { id, requesterId, itemName, neededBy, neededTime, borrowDuration,
//     approximateArea, details, status: "open", createdAt }
import { Router } from "express";
import { earliestToday, isDate } from "./bookings.js";
import { quickBorrowStore } from "../services/quickBorrow.js";

export const quickBorrowRouter = Router();

// Pick the store for this request.
quickBorrowRouter.use(async (request, _response, next) => {
  request.quickBorrow = await quickBorrowStore(request.app.locals);
  next();
});

// Every open request, newest first.
quickBorrowRouter.get("/", async (request, response) => {
  const requests = await request.quickBorrow.list();
  response.json(requests.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
});

const REQUIRED_TEXT = ["itemName", "borrowDuration", "approximateArea", "details"];

// Add a request from the current user. neededTime is optional, the rest are required.
quickBorrowRouter.post("/", async (request, response) => {
  const { currentUserId } = request;
  const body = request.body ?? {};
  const { neededBy, neededTime = "" } = body;

  if (REQUIRED_TEXT.some((field) => typeof body[field] !== "string" || !body[field].trim())) {
    return response.status(400).json({ error: `${REQUIRED_TEXT.join(", ")} must be non-empty text.` });
  }
  if (!isDate(neededBy)) {
    return response.status(400).json({ error: "neededBy must be a date in YYYY-MM-DD form." });
  }
  if (neededBy < earliestToday()) {
    return response.status(400).json({ error: "neededBy cannot be in the past." });
  }
  if (typeof neededTime !== "string") {
    return response.status(400).json({ error: "neededTime must be text." });
  }

  const quickBorrowRequest = await request.quickBorrow.create({
    requesterId: currentUserId,
    itemName: body.itemName.trim(),
    borrowDuration: body.borrowDuration.trim(),
    approximateArea: body.approximateArea.trim(),
    details: body.details.trim(),
    neededBy,
    neededTime,
    status: "open",
    createdAt: new Date().toISOString(),
  });
  response.status(201).json(quickBorrowRequest);
});
