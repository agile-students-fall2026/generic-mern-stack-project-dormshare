import { Router } from "express";
import { HttpError, requireRecord } from "../errors.js";
import { bodyId, validateRequest } from "../middleware/validateRequest.js";
import { requireUser } from "../middleware/currentUser.js";
import { findListing } from "../services/conversations.js";
import { publicListing, savedItemsStore } from "../services/savedItems.js";

export function createRenterDashboardRouter() {
  const router = Router();
  // Saves live in MongoDB with the SavedItem model (#215); this map is only the
  // fixture-test fallback.
  const savedIdsByUser = new Map();
  const savedItems = (request) => savedItemsStore(request.app, savedIdsByUser);
  const validateSavedItem = () => validateRequest([bodyId("listingId")], {
    message: "A positive integer listingId is required.",
  });

  // The renter's bookings. With the Booking model (#207) they are read from
  // MongoDB; the mock store is only the fixture-test fallback (#215).
  router.get("/rentals/mine", requireUser, async (request, response) => {
    const { Booking, Listing } = request.app.locals.database?.models ?? {};
    const userId = request.currentUserId;
    let rentals;
    let listings;
    if (Booking) {
      rentals = (await Booking.find({ borrowerId: userId }).sort({ id: 1 })).map((booking) => booking.toJSON());
      const ids = [...new Set(rentals.map((rental) => rental.listingId))];
      listings = !ids.length ? [] : Listing
        ? await Listing.find({ id: { $in: ids } }).select("id title").lean()
        : (await request.app.locals.mockDataStore.load()).listings;
    } else {
      ({ listings, rentals } = await request.app.locals.mockDataStore.load());
      rentals = rentals.filter((rental) => rental.borrowerId === userId);
    }
    const listingTitles = new Map(listings.map(({ id, title }) => [id, title]));

    response.json(rentals.map((rental) => ({
      ...rental,
      listingTitle: listingTitles.get(rental.listingId) ?? rental.listingTitle ?? "Listing unavailable",
    })));
  });

  router.get("/saved-items", requireUser, async (request, response) => {
    response.json(await savedItems(request).list(request.currentUserId));
  });

  router.post("/saved-items", requireUser, validateSavedItem(), async (request, response) => {
    const { listingId } = request.validated.body;
    const userId = request.currentUserId;

    const listing = requireRecord(
      await findListing(request.app, listingId),
      "Listing not found.",
    );
    if (listing.status !== "published") throw new HttpError(404, "Listing not found.");
    if (listing.ownerId === userId) {
      throw new HttpError(403, "You cannot save your own listing.");
    }

    const created = await savedItems(request).add(userId, listingId);
    response.status(created ? 201 : 200).json(publicListing(request.app, listing));
  });

  router.delete("/saved-items", requireUser, validateSavedItem(), async (request, response) => {
    const { listingId } = request.validated.body;
    await savedItems(request).remove(request.currentUserId, listingId);
    response.status(204).end();
  });

  return router;
}
