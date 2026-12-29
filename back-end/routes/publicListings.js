import { bookingStore, BLOCKING_STATUSES } from "./bookings.js";
import { Router } from "express";
import { listingCategories } from "../../shared/options.mjs";
import { isPositiveId } from "../middleware/validateRequest.js";
import { publicDisplayName } from "../services/publicUser.js";

export const publicListingsRouter = Router();

publicListingsRouter.get("/", async (request, response) => {
  const { search = "", category = "" } = request.query;
  if (typeof search !== "string" || typeof category !== "string" ||
      (category !== "" && !listingCategories.includes(category))) {
    return response.status(400).json({ error: "Invalid listing filters." });
  }

  const searchText = search.trim().toLowerCase();
  const database = request.app.locals.database;

  if (database) {
    const filter = { status: "published" };
    if (category) filter.category = category;
    if (searchText) {
      filter.$expr = { $regexMatch: {
        input: { $concat: ["$title", " ", "$description"] },
        regex: searchText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        options: "i",
      } };
    }
    return response.json(await database.models.Listing.find(filter).sort({ id: -1 }));
  }

  const { listings } = await request.app.locals.mockDataStore.load();
  const results = listings.filter((listing) =>
    listing.status === "published" &&
    (category === "" || listing.category === category) &&
    `${listing.title} ${listing.description}`.toLowerCase().includes(searchText),
  );

  response.json(results);
});

publicListingsRouter.get("/:id", async (request, response) => {
  const id = request.params.id;
  const database = request.app.locals.database;
  let listing;

  if (database) {
    if (/^[1-9]\d*$/.test(id) && isPositiveId(Number(id))) {
      listing = await database.models.Listing.findOne({ id: Number(id), status: "published" });
    }
  } else {
    const { listings } = await request.app.locals.mockDataStore.load();
    listing = listings.find((item) =>
      item.status === "published" && String(item.id) === id,
    );
  }

  if (!listing) return response.status(404).json({ error: "Listing not found." });
  const [owner] = await request.app.locals.accounts.directory([String(listing.ownerId)]);
  response.json({ ...(database ? listing.toJSON() : listing), ownerName: publicDisplayName(owner) });
});

// Dates only: never return booking IDs, participant identities or rental terms.
publicListingsRouter.get("/:id/availability", async (request, response) => {
  const id = Number(request.params.id);
  if (!/^[1-9]\d*$/.test(request.params.id) || !isPositiveId(id)) {
    return response.status(404).json({ error: "Listing not found." });
  }
  const store = await bookingStore(request.app);
  const listing = await store.findListing(id);
  if (!listing || listing.status !== "published") return response.status(404).json({ error: "Listing not found." });
  const rentals = await store.list({ listingId: id });
  response.set("Cache-Control", "no-store").json({ ranges: [
    ...(listing.unavailableDates ?? []).map(({ startDate, endDate }) => ({ startDate, endDate, reason: "owner" })),
    ...rentals.filter((rental) => BLOCKING_STATUSES.includes(rental.status))
      .map(({ startDate, endDate }) => ({ startDate, endDate, reason: "booked" })),
  ].sort((a, b) => a.startDate.localeCompare(b.startDate)) });
});
