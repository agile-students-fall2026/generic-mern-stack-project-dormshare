import { Router } from "express";
import { body } from "express-validator";
import { listingCategories, listingStatuses } from "../../shared/options.mjs";
import { requireUser } from "../middleware/currentUser.js";
import { isPositiveId, validateRequest } from "../middleware/validateRequest.js";

export const ownerListingsRouter = Router();

const requiredText = (field) => body(field)
  .custom((value) => typeof value === "string" && Boolean(value.trim()))
  .withMessage("Required text.").bail().trim();

const validateDetails = validateRequest([
  requiredText("title"),
  body("category").custom((value) => listingCategories.includes(value)).withMessage("Invalid category."),
  requiredText("description"),
  body("price").custom((value) => Number.isFinite(value) && value >= 0).withMessage("Invalid price."),
  requiredText("rentalTerms"),
], { message: "Invalid listing details." });

const validateStatus = validateRequest([
  body("status").custom((value) => listingStatuses.includes(value)).withMessage("Invalid status."),
], { message: "Invalid listing status." });

async function loadOwnerListing(request, response, next) {
  const id = request.params.id;
  const database = request.app.locals.database;
  let listing;

  if (database) {
    if (/^[1-9]\d*$/.test(id) && isPositiveId(Number(id))) {
      listing = await database.models.Listing.findOne({ id: Number(id) });
    }
  } else {
    const data = await request.app.locals.mockDataStore.load();
    listing = data.listings.find((item) => String(item.id) === id);
  }

  if (!listing) return response.status(404).json({ error: "Listing not found." });
  if (listing.ownerId !== request.currentUserId) {
    return response.status(403).json({ error: "You can only manage your own listings." });
  }
  request.ownerListing = listing;
  next();
}

// Mount before the public listing router so /mine is not treated as an item ID.
ownerListingsRouter.get("/mine", requireUser, async (request, response) => {
  const database = request.app.locals.database;
  if (database) {
    return response.json(await database.models.Listing
      .find({ ownerId: request.currentUserId }).sort({ id: -1 }));
  }

  const data = await request.app.locals.mockDataStore.load();
  response.json(data.listings.filter((listing) => listing.ownerId === request.currentUserId));
});

ownerListingsRouter.post("/", requireUser, validateDetails, async (request, response) => {
  const database = request.app.locals.database;
  const data = database ? null : await request.app.locals.mockDataStore.load();
  const id = database
    ? await database.allocateId("listing")
    : Math.max(0, ...data.listings.map((listing) => listing.id)) + 1;

  const listing = {
    ...request.validated.body,
    id,
    ownerId: request.currentUserId,
    image: `https://picsum.photos/seed/dormshare-${id}/320/240`,
    status: "draft",
  };

  if (database) {
    return response.status(201).json(await database.models.Listing.create(listing));
  }

  data.listings.unshift(listing);
  response.status(201).json(listing);
});

ownerListingsRouter.put("/:id", requireUser, loadOwnerListing, validateDetails, async (request, response) => {
  Object.assign(request.ownerListing, request.validated.body);
  if (request.app.locals.database) await request.ownerListing.save();
  response.json(request.ownerListing);
});

ownerListingsRouter.patch("/:id/status", requireUser, loadOwnerListing, validateStatus, async (request, response) => {
  request.ownerListing.status = request.validated.body.status;
  if (request.app.locals.database) await request.ownerListing.save();
  response.json(request.ownerListing);
});
