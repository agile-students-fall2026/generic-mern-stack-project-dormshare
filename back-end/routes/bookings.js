// Booking (#91), extension (#95) and cancellation (#99) routes.
// #207: when the shared database registers the Booking model, requests, lists and
// owner decisions are stored in MongoDB; otherwise (fixture tests) they use the
// shared mock data store. #208 moves extensions and cancellations over too.
import { rangeUnavailable } from "../../shared/availability.mjs";
import { Router } from "express";
import { isCalendarDate } from "../middleware/validateRequest.js";

export const bookingsRouter = Router();

const sameId = (a, b) => String(a) === String(b);
// A real calendar date in YYYY-MM-DD form. Rejects 2026-13-01, 2026-02-30 and
// 2026-02-29 (not a leap year), which Date would otherwise roll over or reject.
export const isDate = isCalendarDate;
// The earliest calendar date that is "today" anywhere (UTC-12). The booking form
// blocks start dates before the viewer's local today; the server can't see the
// viewer's time zone, so it accepts any date that is today somewhere and rejects
// dates that are already past everywhere.
export const earliestToday = (now = new Date()) =>
  new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString().slice(0, 10);
const countDays = (start, end) => Math.round((new Date(end) - new Date(start)) / 86400000);
const roundCents = (amount) => Math.round(amount * 100) / 100;

const isRate = (value) => Number.isFinite(value) && value >= 0;

// Statuses that hold the item for their dates. A listing can't have two of
// these overlapping (end dates are exclusive: a booking may start on the day
// another one is returned).
export const BLOCKING_STATUSES = ["confirmed", "active", "extension_requested"];
const overlaps = (rental, startDate, endDate) => rental.startDate < endDate && startDate < rental.endDate;
export const DATES_TAKEN = "Those dates are unavailable for this listing.";
const EXTRA_DAYS_TAKEN = "The item is unavailable for those extra days.";

// Daily rate for a booking: the agreed rate stored on it, falling back to the
// listing's current price like the frontend dailyRate(). Null if neither is usable.
const dailyRate = async (bookings, rental) => {
  if (isRate(rental.terms?.pricePerDay)) return rental.terms.pricePerDay;
  const listingPrice = (await bookings.findListing(rental.listingId))?.price;
  return isRate(listingPrice) ? listingPrice : null;
};

const fail = (response, status, error) => response.status(status).json({ error });

// ---- Storage ----
// Both stores expose the same small interface so the routes don't care where
// bookings live. transition() is a conditional update: it only applies if the
// booking still has the expected status (and any `expected` fields, such as the
// extension cycle), so two competing or stale decisions can't both win.
// `expected` keys may be dotted paths; null also matches a missing field.
//
// holdingDates(listingId, work) runs work(store) so that no other change that
// makes a booking of the same listing hold dates can run alongside it. Confirming
// a request and approving an extension use it: they check for an overlap and
// write in one step, so nothing is ever saved and then undone. work may run more
// than once (MongoDB retries a transaction that lost a race), so it only reads
// and writes through the store it's given and returns a result instead of
// answering the request itself.

const valueAt = (object, path) => path.split(".").reduce((value, key) => value?.[key], object) ?? null;
// The extension cycle a request or decision was made in. Older bookings may not
// have the field yet; null matches that in both stores.
const extensionCycle = (rental) => rental.extensionSequence ?? null;

// Keep the extension decision's time separate from later booking changes.
const timestampTransition = (changes) => {
  const now = new Date().toISOString();
  const extension = changes.extensionRequest;
  return {
    ...changes,
    ...(extension && ["approved", "declined", "cancelled"].includes(extension.status)
      ? { extensionRequest: { ...extension, resolvedAt: now } }
      : {}),
    notificationEventAt: now,
  };
};

// Fixture stores are rebuilt per request over the same data, so their per-listing
// queues are kept per rentals array. (With persisted accounts, load() returns a new
// wrapper object on each call, but the rentals array inside it is shared.) holdingDates() chains work for a listing onto
// the previous work for it, so even when two requests' callbacks interleave at
// their awaits, the overlap check and write of one finish before the next starts.
const fixtureQueues = new WeakMap();
// The highest booking ID handed out per rentals array, so an ID reserved by
// newId() is never handed out again even if its booking was never saved.
const fixtureReservedIds = new WeakMap();
const fixtureListingIds = new WeakMap();
export function reserveFixtureListingId(listings, allocate = true, history = []) {
  const deletedIds = history.filter((rental) => rental.listingDeleted).map((rental) => rental.listingId);
  const highest = Math.max(0, fixtureListingIds.get(listings) ?? 0, ...listings.map((item) => item.id), ...deletedIds);
  const id = highest + (allocate ? 1 : 0);
  fixtureListingIds.set(listings, id);
  return id;
}

export function mockBookings(data) {
  return {
    persistent: false,
    // No transactions in memory; callers pass this to other stores as their session.
    session: undefined,
    findListing: async (id) => data.listings.find((listing) => listing.id === id) ?? null,
    find: async (id) => data.rentals.find((rental) => sameId(rental.id, id)) ?? null,
    list: async (filter) => data.rentals.filter((rental) =>
      Object.entries(filter).every(([key, value]) => rental[key] === value)),
    async deleteListing(listing, ownerId) {
      const index = data.listings.findIndex((item) => item.id === listing.id && item.ownerId === ownerId);
      if (index < 0) return false;
      reserveFixtureListingId(data.listings, false);
      for (const rental of data.rentals.filter((item) => item.listingId === listing.id)) {
        Object.assign(rental, { listingTitle: listing.title, listingDeleted: true });
      }
      data.listings.splice(index, 1);
      return true;
    },
    async setAvailability(listingId, ownerId, ranges) {
      const listing = data.listings.find((item) => item.id === listingId && item.ownerId === ownerId);
      if (!listing) return null;
      listing.unavailableDates = ranges;
      return listing;
    },
    hasOverlap: async ({ listingId, startDate, endDate, excludeId, ignoreOwnerBlocks = false }) =>
      (!ignoreOwnerBlocks && rangeUnavailable(data.listings.find((item) => item.id === listingId)?.unavailableDates ?? [], startDate, endDate)) || data.rentals.some((rental) =>
      rental.listingId === listingId && !sameId(rental.id, excludeId) &&
      BLOCKING_STATUSES.includes(rental.status) && overlaps(rental, startDate, endDate)),
    // Reserves a booking ID before the booking is saved (accepting a chat offer
    // records the ID on the offer first, #211).
    async newId() {
      const id = Math.max(0, fixtureReservedIds.get(data.rentals) ?? 0, ...data.rentals.map((item) => item.id)) + 1;
      fixtureReservedIds.set(data.rentals, id);
      return id;
    },
    async create(fields) {
      const rental = {
        ...fields,
        id: fields.id ?? await this.newId(),
        notificationEventAt: new Date().toISOString(),
      };
      data.rentals.push(rental);
      return rental;
    },
    async transition(rental, from, changes, expected = {}) {
      const current = data.rentals.find((item) => sameId(item.id, rental.id));
      if (!current || current.status !== from) return null;
      if (!Object.entries(expected).every(([path, value]) => valueAt(current, path) === (value ?? null))) return null;
      return Object.assign(current, timestampTransition(changes));
    },
    holdingDates(listingId, work) {
      if (!fixtureQueues.has(data.rentals)) fixtureQueues.set(data.rentals, new Map());
      const queues = fixtureQueues.get(data.rentals);
      const previous = queues.get(listingId) ?? Promise.resolve();
      const run = previous.then(() => work(this));
      // Keep the queue going even if this work fails.
      const settled = run.catch(() => {});
      queues.set(listingId, settled);
      settled.then(() => { if (queues.get(listingId) === settled) queues.delete(listingId); });
      return run;
    },
  };
}

export function databaseBookings(database, store, session = null) {
  const { models, allocateId, connection } = database;
  const { Booking, BookingLock, Listing } = models;
  const inSession = { session };
  return {
    persistent: true,
    // The transaction this store runs in (inside holdingDates()), or null. Other
    // stores pass it on so their writes commit or roll back with the booking (#211).
    session,
    // Listings move to MongoDB in #205; until that model is registered, read them
    // from the shared store like the other unmigrated features.
    async findListing(id) {
      if (Listing) return Listing.findOne({ id }, null, inSession).lean();
      const data = await store.load();
      return data.listings.find((listing) => listing.id === id) ?? null;
    },
    find: (id) => Booking.findOne({ id: Number(id) }, null, inSession),
    list: (filter) => Booking.find(filter, null, inSession).sort({ id: 1 }),
    async deleteListing(listing, ownerId) {
      await Booking.updateMany({ listingId: listing.id },
        { $set: { listingTitle: listing.title, listingDeleted: true } }, inSession);
      if (models.SavedItem) await models.SavedItem.deleteMany({ listingId: listing.id }, inSession);
      const result = await Listing.deleteOne({ id: listing.id, ownerId }, inSession);
      return result.deletedCount === 1;
    },
    setAvailability: (id, ownerId, ranges) => Listing.findOneAndUpdate(
      { id, ownerId }, { $set: { unavailableDates: ranges } },
      { returnDocument: "after", runValidators: true, session },
    ),
    async hasOverlap({ listingId, startDate, endDate, excludeId, ignoreOwnerBlocks = false }) {
      if (!ignoreOwnerBlocks) {
        const listing = await this.findListing(listingId);
        if (rangeUnavailable(listing?.unavailableDates ?? [], startDate, endDate)) return true;
      }
      const filter = {
        listingId, status: { $in: BLOCKING_STATUSES },
        startDate: { $lt: endDate }, endDate: { $gt: startDate },
      };
      if (excludeId !== undefined) filter.id = { $ne: excludeId };
      return Boolean(await Booking.exists(filter).session(session));
    },
    newId: () => allocateId("booking", { session }),
    async create(fields) {
      const [booking] = await Booking.create([{
        ...fields,
        id: fields.id ?? await allocateId("booking", { session }),
        notificationEventAt: new Date().toISOString(),
      }], inSession);
      return booking;
    },
    transition: (rental, from, changes, expected = {}) => Booking.findOneAndUpdate(
      { ...expected, id: rental.id, ownerId: rental.ownerId, status: from },
      { $set: timestampTransition(changes) },
      { returnDocument: "after", runValidators: true, session },
    ),
    // One transaction per call. Its first write bumps the listing's lock
    // document, so a second holdingDates() for the same listing conflicts with
    // it: MongoDB aborts one and withTransaction() retries it after the other
    // commits, reading the committed result. Snapshot reads keep the overlap
    // check and the write consistent with each other.
    async holdingDates(listingId, work, attempt = 1) {
      const transactionSession = await connection.startSession();
      try {
        let result;
        await transactionSession.withTransaction(async () => {
          await BookingLock.updateOne({ _id: listingId }, { $inc: { version: 1 } },
            { upsert: true, session: transactionSession });
          result = await work(databaseBookings(database, store, transactionSession));
        }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
        return result;
      } catch (error) {
        // The very first lock document for a listing can be created by two
        // transactions at once; the loser gets a duplicate key. Try it again.
        if (error?.code === 11000 && attempt < 3) return this.holdingDates(listingId, work, attempt + 1);
        throw error;
      } finally {
        await transactionSession.endSession();
      }
    },
  };
}

// The booking store for this app: MongoDB when the Booking models are registered,
// otherwise the shared mock data. Chat offer acceptance uses it too (#211).
export async function bookingStore(app) {
  const { database, mockDataStore } = app.locals;
  if (database?.models?.Booking && database.models.BookingLock) return databaseBookings(database, mockDataStore);
  return mockBookings(await mockDataStore.load());
}

// Pick the store for this request.
bookingsRouter.use(async (request, _response, next) => {
  request.bookings = await bookingStore(request.app);
  next();
});

// Load the booking named in the URL, or answer 404. Non-numeric IDs can't exist.
bookingsRouter.param("id", async (request, response, next, id) => {
  if (/^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))) {
    request.rental = await request.bookings.find(id);
  }
  if (!request.rental) return fail(response, 404, "Booking not found.");
  next();
});

// Borrower requests a published listing for a date range.
bookingsRouter.post("/", async (request, response) => {
  const { bookings, currentUserId } = request;
  const { listingId, startDate, endDate, message = "" } = request.body ?? {};

  if (typeof message !== "string") return fail(response, 400, "message must be text.");

  if (!Number.isSafeInteger(listingId) || listingId < 1) {
    return fail(response, 400, "A positive integer listingId is required.");
  }
  if (!isDate(startDate) || !isDate(endDate) || endDate <= startDate) {
    return fail(response, 400, "startDate and endDate must be YYYY-MM-DD, with endDate after startDate.");
  }
  if (startDate < earliestToday()) return fail(response, 400, "startDate cannot be in the past.");
  const result = await bookings.holdingDates(listingId, async (store) => {
    const listing = await store.findListing(listingId);
    if (!listing || listing.status !== "published") return { status: 404, error: "Listing not found." };
    if (sameId(listing.ownerId, currentUserId)) return { status: 400, error: "You cannot book your own listing." };
    const totalPrice = roundCents(countDays(startDate, endDate) * listing.price);
    if (!Number.isFinite(totalPrice)) return { status: 400, error: "Booking total is too large." };
    if (await store.hasOverlap({ listingId: listing.id, startDate, endDate })) return { status: 409, error: DATES_TAKEN };
    const rental = await store.create({
      listingId: listing.id, ownerId: listing.ownerId, borrowerId: currentUserId,
      startDate, endDate, status: "requested",
      terms: { pricePerDay: listing.price, rentalTerms: listing.rentalTerms, message },
      totalPrice, createdAt: new Date().toISOString().slice(0, 10), extensionRequest: null,
    });
    return { rental };
  });
  if (result.error) return fail(response, result.status, result.error);
  const { rental } = result;
  response.status(201).json(rental);
});

// Requests waiting on the current user as owner.
// Declared before /:id so "requests" isn't read as a booking id.
bookingsRouter.get("/requests", async (request, response) => {
  response.json(await request.bookings.list({ ownerId: request.currentUserId, status: "requested" }));
});

// Extension requests waiting on the current user as owner (#95).
// Declared before /:id so "extension-requests" isn't read as a booking id.
bookingsRouter.get("/extension-requests", async (request, response) => {
  const waiting = await request.bookings.list({ ownerId: request.currentUserId, status: "extension_requested" });
  response.json(waiting.filter((rental) => Boolean(rental.extensionRequest?.newEndDate)));
});

// Only the owner or borrower can see a booking.
bookingsRouter.get("/:id", (request, response) => {
  const { rental, currentUserId } = request;
  if (!sameId(rental.ownerId, currentUserId) && !sameId(rental.borrowerId, currentUserId)) {
    return fail(response, 403, "You are not part of this booking.");
  }
  response.json(rental);
});

// Owner accepts or declines a request. Confirming is refused if the dates now
// overlap another confirmed booking of the same listing.
bookingsRouter.patch("/:id/status", async (request, response) => {
  const { rental, bookings } = request;
  const { status } = request.body ?? {};

  if (!["confirmed", "declined"].includes(status)) {
    return fail(response, 400, 'status must be "confirmed" or "declined".');
  }
  if (!sameId(rental.ownerId, request.currentUserId)) {
    return fail(response, 403, "Only the owner can respond to this request.");
  }
  if (rental.status !== "requested") return fail(response, 409, `Booking is already ${rental.status}.`);

  // A decline shares the listing lock with source-bound chat offers. Only one
  // answer can resolve the request, whether it comes from this page or chat.
  if (status === "declined") {
    const updated = await bookings.holdingDates(rental.listingId, (store) => store.transition(rental, "requested", { status }));
    if (updated) return response.json(updated);
    const current = await bookings.find(rental.id);
    return fail(response, 409, `Booking is already ${current?.status ?? "changed"}.`);
  }

  // Confirming holds the dates, so the overlap check and the write happen in one
  // step that no other confirmation or extension of this listing can interleave with.
  const result = await bookings.holdingDates(rental.listingId, async (store) => {
    const current = await store.find(rental.id);
    if (current?.status !== "requested") return { status: 409, error: `Booking is already ${current?.status ?? "changed"}.` };
    const dates = { listingId: current.listingId, startDate: current.startDate, endDate: current.endDate, excludeId: current.id };
    if (await store.hasOverlap(dates)) return { status: 409, error: DATES_TAKEN };
    const updated = await store.transition(current, "requested", { status: "confirmed" });
    return updated ? { status: 200, booking: updated } : { status: 409, error: "Booking was changed. Try again." };
  });
  if (result.error) return fail(response, result.status, result.error);
  response.json(result.booking);
});

// ---- Extensions (#95, persisted in #208) ----

// Borrower asks to return an active rental later. The extra days must be free.
bookingsRouter.post("/:id/extensions", async (request, response) => {
  const { rental, bookings } = request;
  const { newEndDate } = request.body ?? {};

  if (!sameId(rental.borrowerId, request.currentUserId)) {
    return fail(response, 403, "Only the borrower can request an extension.");
  }
  if (rental.status !== "active") return fail(response, 409, "Only active bookings can be extended.");
  if (!isDate(newEndDate) || newEndDate <= rental.endDate) {
    return fail(response, 400, "newEndDate must be a YYYY-MM-DD date after the current return date.");
  }
  if (newEndDate < earliestToday()) return fail(response, 400, "newEndDate cannot be in the past.");
  const extraDays = { listingId: rental.listingId, startDate: rental.endDate, endDate: newEndDate, excludeId: rental.id };
  if (await bookings.hasOverlap(extraDays)) return fail(response, 409, EXTRA_DAYS_TAKEN);

  // Fenced on the cycle and return date that were checked above, so a request
  // built from a stale copy can't replace a newer one.
  const updated = await bookings.transition(rental, "active", {
    status: "extension_requested",
    extensionSequence: (rental.extensionSequence ?? 0) + 1,
    extensionRequest: { newEndDate, status: "pending" },
  }, { extensionSequence: extensionCycle(rental), endDate: rental.endDate });
  if (!updated) return fail(response, 409, "Only active bookings can be extended.");
  response.status(201).json(updated);
});

// Owner approves or declines. Either way the rental goes back to active;
// if approved, the return date moves and the extra days are added to the total.
bookingsRouter.patch("/:id/extensions", async (request, response) => {
  const { rental, bookings } = request;
  const { approve } = request.body ?? {};

  if (typeof approve !== "boolean") return fail(response, 400, "approve must be true or false.");
  if (!sameId(rental.ownerId, request.currentUserId)) {
    return fail(response, 403, "Only the owner can respond to an extension.");
  }
  if (rental.status !== "extension_requested" || !rental.extensionRequest?.newEndDate ||
      rental.extensionRequest.status !== "pending") {
    return fail(response, 409, "There is no pending extension request.");
  }

  const { newEndDate } = rental.extensionRequest;
  // The decision only applies to the extension it was made for. A delayed answer
  // to an earlier request (same status, newer cycle) gets 409 and changes nothing.
  const sameRequest = {
    extensionSequence: extensionCycle(rental), endDate: rental.endDate, totalPrice: rental.totalPrice,
    "extensionRequest.newEndDate": newEndDate, "extensionRequest.status": "pending",
  };
  const answer = { status: "active", extensionRequest: { newEndDate, status: approve ? "approved" : "declined" } };
  const noPendingRequest = "There is no pending extension request.";

  // Declining holds nothing new, so the fenced conditional update is enough.
  if (!approve) {
    const updated = await bookings.transition(rental, "extension_requested", answer, sameRequest);
    return updated ? response.json(updated) : fail(response, 409, noPendingRequest);
  }

  const pricePerDay = await dailyRate(bookings, rental);
  if (pricePerDay === null) return fail(response, 409, "This booking has no usable daily rate.");
  const totalPrice = roundCents(rental.totalPrice + countDays(rental.endDate, newEndDate) * pricePerDay);
  if (!Number.isFinite(totalPrice)) return fail(response, 400, "Booking total is too large.");

  // Approving holds the extra days. As with confirming, the overlap check and the
  // write happen in one step, so a failed approval is never saved (and so never
  // visible to a later request or extension) and nothing has to be undone.
  const result = await bookings.holdingDates(rental.listingId, async (store) => {
    const current = await store.find(rental.id);
    const stillPending = current?.status === "extension_requested" &&
      Object.entries(sameRequest).every(([path, value]) => valueAt(current, path) === (value ?? null));
    if (!stillPending) return { status: 409, error: noPendingRequest };
    const extraDays = { listingId: current.listingId, startDate: current.endDate, endDate: newEndDate, excludeId: current.id };
    // Someone else may have been confirmed for those days since the request.
    if (await store.hasOverlap(extraDays)) return { status: 409, error: EXTRA_DAYS_TAKEN };
    const updated = await store.transition(current, "extension_requested",
      { ...answer, endDate: newEndDate, totalPrice }, sameRequest);
    return updated ? { status: 200, booking: updated } : { status: 409, error: noPendingRequest };
  });
  if (result.error) return fail(response, result.status, result.error);
  response.json(result.booking);
});

// ---- Cancellation (#99, persisted in #208) ----

// Before pickup: the borrower can withdraw a request; once confirmed, either
// person can cancel. Owners decline requests instead of cancelling them.
bookingsRouter.post("/:id/cancel", async (request, response) => {
  const { rental, bookings, currentUserId } = request;
  const isBorrower = sameId(rental.borrowerId, currentUserId);
  const isOwner = sameId(rental.ownerId, currentUserId);

  if (!isBorrower && !isOwner) return fail(response, 403, "You are not part of this booking.");
  const allowed = (rental.status === "requested" && isBorrower) || rental.status === "confirmed";
  if (!allowed) {
    const reason = rental.status === "requested"
      ? "Owners decline requests instead of cancelling them."
      : `A ${rental.status} booking cannot be cancelled.`;
    return fail(response, 409, reason);
  }

  const fromStatus = rental.status;
  const updated = await bookings.holdingDates(rental.listingId, (store) => store.transition(rental, fromStatus, { status: "cancelled" }));
  if (!updated) {
    // Changed in between (picked up, declined, or already cancelled).
    const current = await bookings.find(rental.id);
    return fail(response, 409, `A ${current?.status ?? "changed"} booking cannot be cancelled.`);
  }
  response.json(updated);
});
