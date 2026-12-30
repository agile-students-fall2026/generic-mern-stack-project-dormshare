// Pickup and return routes (#113). With the shared database (#209), bookings and their
// pickup/return records are stored through the Booking model (models/booking.js);
// fixture tests without a database use the shared mock data store. Both go through
// the booking stores in routes/bookings.js.
//
// A rental looks like the one from /api/bookings. Pickup adds
//   pickupCheck: { condition, accessoriesComplete, notes, confirmedBy, confirmedAt }
// and return adds the same fields as returnCheck. Each check is saved in the same
// conditional update as its status change, so a check can't exist without the
// transition or the other way round, and a repeat (double click, two tabs) gets 409.
import { Router } from "express";
import { itemConditions } from "../../shared/options.mjs";
import { HANDOFF_NOTES_LIMIT } from "../models/booking.js";
import { databaseBookings, mockBookings } from "./bookings.js";

export const handoffRouter = Router();

const sameId = (a, b) => String(a) === String(b);
const fail = (response, status, error) => response.status(status).json({ error });
const isIdParam = (value) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));

// Pick the booking store for this request, like the booking routes do.
handoffRouter.use(async (request, _response, next) => {
  const { database, mockDataStore } = request.app.locals;
  request.bookings = database?.models?.Booking && database.models.BookingLock
    ? databaseBookings(database, mockDataStore)
    : mockBookings(await mockDataStore.load());
  next();
});

// Load the rental named in the URL, or answer 404. Only its owner or borrower may use it.
handoffRouter.param("rentalId", async (request, response, next, rentalId) => {
  request.rental = isIdParam(rentalId) ? await request.bookings.find(rentalId) : null;
  if (!request.rental) return fail(response, 404, "Booking not found.");

  const { ownerId, borrowerId } = request.rental;
  if (!sameId(ownerId, request.currentUserId) && !sameId(borrowerId, request.currentUserId)) {
    return fail(response, 403, "You are not part of this booking.");
  }
  next();
});

// The rental with its pickup and return checks, once they exist.
handoffRouter.get("/:rentalId", (request, response) => {
  response.json(request.rental);
});

// Condition, accessories and notes recorded at a handoff, or an error message if the
// body is invalid. Validated here, before anything is written. accessoriesComplete
// defaults to false and notes to an empty string.
function buildCheck(body, userId) {
  const { condition, accessoriesComplete = false, notes = "" } = body ?? {};
  if (!itemConditions.includes(condition)) {
    return { error: `condition must be one of: ${itemConditions.join(", ")}.` };
  }
  if (typeof accessoriesComplete !== "boolean") return { error: "accessoriesComplete must be true or false." };
  if (typeof notes !== "string") return { error: "notes must be text." };
  if (notes.trim().length > HANDOFF_NOTES_LIMIT) {
    return { error: `notes must be ${HANDOFF_NOTES_LIMIT} characters or fewer.` };
  }

  return {
    check: {
      condition,
      accessoriesComplete,
      notes: notes.trim(),
      confirmedBy: userId,
      confirmedAt: new Date().toISOString(),
    },
  };
}

// One handoff step: who may confirm it, which status it moves from and to, and
// where its check is stored.
function handoffStep({ actor, actorError, from, to, field, verb }) {
  return async (request, response) => {
    const { rental, bookings, currentUserId } = request;
    const { check, error } = buildCheck(request.body, currentUserId);

    if (error) return fail(response, 400, error);
    if (!sameId(rental[actor], currentUserId)) return fail(response, 403, actorError);
    const allowed = Array.isArray(from) ? from : [from];
    if (!allowed.includes(rental.status)) return fail(response, 409, `A ${rental.status} booking cannot be ${verb}.`);

    // Conditional on the status and on no check being recorded yet, so only one of
    // two confirmations at the same moment is saved; the other gets 409.
    const updated = await bookings.holdingDates(rental.listingId, async (store) => {
      const current = await store.find(rental.id);
      if (!current || !allowed.includes(current.status)) return null;
      return store.transition(current, current.status, {
        status: to, [field]: check,
        ...(field === "returnCheck" && current.extensionRequest?.status === "pending"
          ? { extensionRequest: { newEndDate: current.extensionRequest.newEndDate, status: "cancelled" } }
          : {}),
      }, {
        [field]: null,
        // A delayed return must not overwrite a newer extension cycle that has
        // reached the same workflow status since this read.
        ...(field === "returnCheck" ? {
          extensionSequence: current.extensionSequence ?? null,
          endDate: current.endDate, totalPrice: current.totalPrice,
        } : {}),
      });
    });
    if (!updated) {
      const current = await bookings.find(rental.id);
      return fail(response, 409, `A ${current?.status ?? "changed"} booking cannot be ${verb}.`);
    }
    response.json(updated);
  };
}

// Borrower confirms pickup: confirmed -> active.
handoffRouter.post("/:rentalId/pickup", handoffStep({
  actor: "borrowerId", actorError: "Only the borrower can confirm pickup.",
  from: "confirmed", to: "active", field: "pickupCheck", verb: "picked up",
}));

// Owner confirms return from active or a pending extension, closing that request.
handoffRouter.post("/:rentalId/return", handoffStep({
  actor: "ownerId", actorError: "Only the owner can confirm the return.",
  from: ["active", "extension_requested"], to: "completed", field: "returnCheck", verb: "returned",
}));
