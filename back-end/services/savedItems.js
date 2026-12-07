// Saved items storage (#215). With the shared database's SavedItem model, saves
// live in MongoDB; otherwise (fixture tests) they stay in a per-user Set kept in
// memory by the router. Listings come from the Listing model once registered,
// otherwise from the shared mock data store. Both versions expose the same
// interface so the routes don't care where saves live.

// Only published listings are ever shown, so a paused or removed listing drops
// out of a user's saved list without deleting the save.
const published = (listing) => listing?.status === "published";

// findListing() returns a raw (lean) database object. Run it through the Listing
// schema's toJSON so the response drops _id, __v and the private timestamps, like
// the saved list does. Fixture listings are already in the public shape.
export function publicListing(app, listing) {
  const { Listing } = app.locals.database?.models ?? {};
  return Listing ? Listing.hydrate(listing).toJSON() : listing;
}

async function listingsByIds(app, ids) {
  if (ids.length === 0) return [];
  const { Listing } = app.locals.database?.models ?? {};
  if (Listing) {
    const found = await Listing.find({ id: { $in: ids }, status: "published" }).sort({ id: 1 });
    return found.map((listing) => (typeof listing.toJSON === "function" ? listing.toJSON() : listing));
  }
  const { listings } = await app.locals.mockDataStore.load();
  return listings.filter((listing) => ids.includes(listing.id) && published(listing));
}

// memory: Map of userId -> Set of listing IDs, used only without the database.
export function savedItemsStore(app, memory = new Map()) {
  const { SavedItem } = app.locals.database?.models ?? {};

  if (SavedItem) {
    return {
      persistent: true,
      async list(userId) {
        const saved = await SavedItem.find({ userId }).select("listingId").lean();
        return listingsByIds(app, saved.map((item) => item.listingId));
      },
      // Returns true for a new save, false if the user had already saved it.
      // The unique { userId, listingId } index settles two saves at the same moment.
      async add(userId, listingId) {
        try {
          await SavedItem.create({ userId, listingId });
          return true;
        } catch (error) {
          if (error.code === 11000) return false;
          throw error;
        }
      },
      async remove(userId, listingId) {
        await SavedItem.deleteOne({ userId, listingId });
      },
    };
  }

  return {
    persistent: false,
    list: (userId) => listingsByIds(app, [...(memory.get(userId) ?? [])]),
    async add(userId, listingId) {
      let ids = memory.get(userId);
      if (!ids) memory.set(userId, ids = new Set());
      if (ids.has(listingId)) return false;
      ids.add(listingId);
      return true;
    },
    async remove(userId, listingId) {
      const ids = memory.get(userId);
      if (ids?.delete(listingId) && ids.size === 0) memory.delete(userId);
    },
  };
}
