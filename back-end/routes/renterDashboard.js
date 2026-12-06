import { Router } from "express";
import { HttpError, requireRecord } from "../errors.js";
import { bodyId, validateRequest } from "../middleware/validateRequest.js";
import { requireUser } from "../middleware/currentUser.js";
import { findListing } from "../services/conversations.js";
import { savedItemsStore } from "../services/savedItems.js";

export function createRenterDashboardRouter() {
  const router = Router();
  // Saves live in MongoDB with the SavedItem model (#215); this map is only the
  // fixture-test fallback.
  const savedIdsByUser = new Map();
  const savedItems = (request) => savedItemsStore(request.app, savedIdsByUser);
  const validateSavedItem = () => validateRequest([bodyId("listingId")], {
    message: "A positive integer listingId is required.",
  });

  router.get("/rentals/mine", requireUser, async (request, response) => {
    const { listings, rentals } = await request.app.locals.mockDataStore.load();
    const listingTitles = new Map(listings.map(({ id, title }) => [id, title]));
    const borrowedRentals = rentals
      .filter((rental) => rental.borrowerId === request.currentUserId)
      .map((rental) => ({
        ...rental,
        listingTitle: listingTitles.get(rental.listingId) ?? "Listing unavailable",
      }));

    response.json(borrowedRentals);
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
    response.status(created ? 201 : 200).json(listing);
  });

  router.delete("/saved-items", requireUser, validateSavedItem(), async (request, response) => {
    const { listingId } = request.validated.body;
    await savedItems(request).remove(request.currentUserId, listingId);
    response.status(204).end();
  });

  return router;
}
