import { Router } from "express";
import { rentalStatuses } from "../../shared/options.mjs";
import { publicDisplayName } from "../services/publicUser.js";

export const ownerDashboardRouter = Router();

// The response and the filter use the same comparison day. A browser in another
// time zone displays this result instead of recalculating it from its local day.
export function ownerRentalDisplayStatus(rental, today = new Date().toISOString().slice(0, 10)) {
  return ["active", "extension_requested"].includes(rental.status) && rental.endDate < today ? "overdue" : rental.status;
}

ownerDashboardRouter.get("/dashboard", async (request, response) => {
  const query = request.query;
  const { search = "", status = "all" } = query;
  if (Object.keys(query).some((key) => !["search", "status"].includes(key)) ||
      typeof search !== "string" || typeof status !== "string" ||
      (status !== "all" && status !== "overdue" && !rentalStatuses.includes(status))) {
    return response.status(400).json({ error: "Invalid dashboard filters." });
  }

  const searchText = search.trim().toLowerCase();
  const database = request.app.locals.database;
  let ownedRentals, listingRows, userRows;

  if (database) {
    const { Booking, Listing, User } = database.models;
    const bookings = await Booking.find({ ownerId: request.currentUserId }).sort({ id: 1 });
    ownedRentals = bookings.map((booking) => booking.toJSON());

    [listingRows, userRows] = await Promise.all([
      Listing.find({ id: { $in: ownedRentals.map((rental) => rental.listingId) } })
        .select("id title -_id").lean(),
      User.find({ id: { $in: ownedRentals.map((rental) => rental.borrowerId) } })
        .select("id name displayName -_id").lean(),
    ]);
  } else {
    const data = await request.app.locals.mockDataStore.load();
    ownedRentals = data.rentals.filter((rental) => rental.ownerId === request.currentUserId);
    listingRows = data.listings;
    userRows = data.users;
  }

  const listings = new Map(listingRows.map((listing) => [listing.id, listing]));
  const users = new Map(userRows.map((user) => [user.id, { name: publicDisplayName(user) }]));
  let income = 0;
  let correction = 0;
  // Preserve low-order digits when adding many completed rental prices.
  for (const rental of ownedRentals) {
    if (rental.status !== "completed") continue;
    const price = rental.totalPrice - correction;
    const total = income + price;
    correction = (total - income) - price;
    income = total;
  }
  const summary = {
    totalRentals: ownedRentals.length,
    activeRentals: ownedRentals.filter((rental) => ["active", "extension_requested"].includes(rental.status)).length,
    // Compensate for floating-point error at half-cent boundaries.
    recordedIncome: Math.round((income + Number.EPSILON * Math.max(1, income)) * 100) / 100,
  };
  const today = new Date().toISOString().slice(0, 10);
  const filteredRentals = ownedRentals.filter((rental) => {
    const overdue = ownerRentalDisplayStatus(rental, today) === "overdue";
    if (status === "overdue" ? !overdue : status !== "all" && rental.status !== status) return false;
    return [listings.get(rental.listingId)?.title ?? rental.listingTitle ?? "", users.get(rental.borrowerId)?.name ?? "", rental.borrowerId]
      .some((value) => value.toLowerCase().includes(searchText));
  });
  const rentals = filteredRentals.map((rental) => ({
    ...rental,
    displayStatus: ownerRentalDisplayStatus(rental, today),
    listingTitle: listings.get(rental.listingId)?.title ?? rental.listingTitle ?? "Listing unavailable",
    borrowerName: users.get(rental.borrowerId)?.name ?? rental.borrowerId,
  }));

  response.json({ summary, rentals });
});
