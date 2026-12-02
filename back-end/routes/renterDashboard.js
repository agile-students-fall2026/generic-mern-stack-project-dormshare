import { Router } from "express";
import { HttpError, requireRecord } from "../errors.js";
import { bodyId, validateRequest } from "../middleware/validateRequest.js";
import { requireUser } from "../middleware/currentUser.js";

export function createRenterDashboardRouter() {
  const router = Router();
  const savedIdsByUser = new Map();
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
    const { listings } = await request.app.locals.mockDataStore.load();
    const savedIds = savedIdsByUser.get(request.currentUserId);
    response.json(listings.filter((listing) =>
      listing.status === "published" && savedIds?.has(listing.id),
    ));
  });

  router.post("/saved-items", requireUser, validateSavedItem(), async (request, response) => {
    const { listingId } = request.validated.body;

    const userId = request.currentUserId;
    const { listings } = await request.app.locals.mockDataStore.load();
    const listing = requireRecord(
      listings.find((item) => item.id === listingId && item.status === "published"),
      "Listing not found.",
    );
    if (listing.ownerId === userId) {
      throw new HttpError(403, "You cannot save your own listing.");
    }

    let savedIds = savedIdsByUser.get(userId);
    if (!savedIds) {
      savedIds = new Set();
      savedIdsByUser.set(userId, savedIds);
    }
    if (savedIds.has(listingId)) return response.json(listing);

    savedIds.add(listingId);
    response.status(201).json(listing);
  });

  router.delete("/saved-items", requireUser, validateSavedItem(), (request, response) => {
    const { listingId } = request.validated.body;

    const userId = request.currentUserId;
    const savedIds = savedIdsByUser.get(userId);
    if (savedIds?.delete(listingId) && savedIds.size === 0) savedIdsByUser.delete(userId);
    response.status(204).end();
  });

  return router;
}
