import { mergeRanges, validUnavailableDates } from "../../shared/availability.mjs";
import { bookingStore, reserveFixtureListingId } from "./bookings.js";
import { terminalRentalStatuses } from "../../shared/deletedListing.mjs";
import { Router } from "express";
import { body } from "express-validator";
import multer from "multer";
import { HttpError } from "../errors.js";
import { maxPhotoBytes, placeholderImage } from "../services/listingPhotos.js";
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
  if (!/^[1-9]\d*$/.test(id) || !isPositiveId(Number(id))) return response.status(404).json({ error: "Listing not found." });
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

// A hydrated legacy document gets unavailableDates: [] from the schema default.
// Saving that whole document can write the default over a block committed after
// loadOwnerListing. Ordinary edits update only their own fields, and return the
// current record, so they neither erase availability nor show an obsolete copy.
async function updateOwnerFields(request, changes) {
  const listing = request.ownerListing;
  const database = request.app.locals.database;
  if (!database) {
    const data = await request.app.locals.mockDataStore.load();
    const current = data.listings.find((item) => item.id === listing.id && item.ownerId === request.currentUserId);
    if (!current) throw new HttpError(404, "Listing not found.");
    return Object.assign(current, changes);
  }
  const updated = await database.models.Listing.findOneAndUpdate(
    { id: listing.id, ownerId: request.currentUserId },
    { $set: changes },
    { returnDocument: "after", runValidators: true },
  );
  if (!updated) throw new HttpError(404, "Listing not found.");
  return updated;
}

// Reserve capacity before Multer buffers the body. Hold it through decoding and
// provider storage, and release it once even if the client disconnects.
let activePhotoUploads = 0;
function admitPhoto(request, response, next) {
  if (activePhotoUploads >= 2) return next(new HttpError(429, "Photo uploads are busy. Try again shortly.", { retryAfter: 1 }));
  activePhotoUploads += 1;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    activePhotoUploads -= 1;
    response.off("finish", release);
    response.off("close", onClose);
  };
  const onClose = () => { if (!request.photoProcessing) release(); };
  request.releasePhotoAdmission = release;
  response.once("finish", release);
  response.once("close", onClose);
  next();
}

const receivePhoto = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxPhotoBytes, files: 1, fields: 0, parts: 2 },
}).single("photo");

// Runs only after the owner has been identified and the listing is confirmed to be theirs,
// so nobody else can make the server buffer an upload for a listing they do not own.
function uploadPhoto(request, response, next) {
  receivePhoto(request, response, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      return next(error.code === "LIMIT_FILE_SIZE"
        ? new HttpError(413, "That photo is larger than 5 MB.")
        : new HttpError(400, 'Send one photo in the "photo" field.'));
    }
    next(error);
  });
}

// The listing write is authoritative. A provider cleanup failure must not report
// a failed save after the new photo or placeholder is already committed.
async function cleanUpPhoto(photos, url) {
  try { await photos.remove(url); }
  catch { console.warn("Listing photo cleanup could not complete."); }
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
    : reserveFixtureListingId(data.listings, true, data.rentals);

  const listing = {
    ...request.validated.body,
    id,
    ownerId: request.currentUserId,
    image: placeholderImage,
    status: "draft",
  };

  if (database) {
    return response.status(201).json(await database.models.Listing.create(listing));
  }

  data.listings.unshift(listing);
  response.status(201).json(listing);
});

ownerListingsRouter.put("/:id", requireUser, loadOwnerListing, validateDetails, async (request, response) => {
  response.json(await updateOwnerFields(request, request.validated.body));
});

ownerListingsRouter.patch("/:id/status", requireUser, loadOwnerListing, validateStatus, async (request, response) => {
  response.json(await updateOwnerFields(request, { status: request.validated.body.status }));
});

// Photos are optional. A listing without one keeps the shared placeholder image.
ownerListingsRouter.put("/:id/photo", requireUser, loadOwnerListing, admitPhoto, uploadPhoto, async (request, response) => {
  request.photoProcessing = true;
  try {
    if (response.destroyed) throw new HttpError(400, "Photo upload was interrupted.");
    if (!request.file) throw new HttpError(400, "Choose a photo to upload.");
    const photos = request.app.locals.listingPhotos;
    const listing = request.ownerListing;
    const previous = listing.image;
    const url = await photos.save(request.file.buffer);
    let updated;
    try {
      updated = await updateOwnerFields(request, { image: url });
    } catch (error) {
      await cleanUpPhoto(photos, url);
      throw error;
    }
    if (previous !== url) await cleanUpPhoto(photos, previous);
    response.json(updated);
  } finally { request.releasePhotoAdmission(); }
});

ownerListingsRouter.delete("/:id/photo", requireUser, loadOwnerListing, async (request, response) => {
  const photos = request.app.locals.listingPhotos;
  const listing = request.ownerListing;
  const previous = listing.image;
  const updated = await updateOwnerFields(request, { image: placeholderImage });
  await cleanUpPhoto(photos, previous);
  response.json(updated);
});

// Use the same listing lock as confirmations, chat acceptance and extensions.
ownerListingsRouter.put("/:id/availability", requireUser, loadOwnerListing,
  validateRequest([body("unavailableDates").custom(validUnavailableDates)
    .withMessage("Send up to 100 valid pickup/available-again date ranges.")], { exactBody: true }),
  async (request, response) => {
    const ranges = mergeRanges(request.validated.body.unavailableDates);
    const bookings = await bookingStore(request.app);
    const result = await bookings.holdingDates(request.ownerListing.id, async (store) => {
      const listing = await store.findListing(request.ownerListing.id);
      if (!listing || listing.ownerId !== request.currentUserId) return null;
      for (const range of ranges) {
        if (await store.hasOverlap({ listingId: listing.id, ...range, ignoreOwnerBlocks: true })) {
          throw new HttpError(409, "Those dates overlap an existing booking. Existing rentals cannot be blocked.");
        }
      }
      return store.setAvailability(listing.id, request.currentUserId, ranges);
    });
    if (!result) throw new HttpError(404, "Listing not found.");
    response.json(result);
  });

ownerListingsRouter.delete("/:id", requireUser, loadOwnerListing, async (request, response) => {
  const bookings = await bookingStore(request.app);
  const deleted = await bookings.holdingDates(request.ownerListing.id, async (store) => {
    const listing = await store.findListing(request.ownerListing.id);
    if (!listing) throw new HttpError(404, "Listing not found.");
    if (listing.ownerId !== request.currentUserId) throw new HttpError(403, "You can only manage your own listings.");
    const rentals = await store.list({ listingId: listing.id });
    if (rentals.some((rental) => !terminalRentalStatuses.includes(rental.status))) {
      throw new HttpError(409, "Resolve all rental requests and ongoing rentals before deleting this listing. Decline requests, cancel confirmed rentals, or complete active rentals first.");
    }
    if (!await store.deleteListing(listing, request.currentUserId)) throw new HttpError(404, "Listing not found.");
    return listing;
  });
  await cleanUpPhoto(request.app.locals.listingPhotos, deleted.image);
  response.status(204).end();
});
