// Review storage (#216). With the shared database's Review model, reviews live in
// MongoDB; otherwise (fixture tests) they stay in the shared mock data store. Both
// versions expose the same interface so the routes don't care where reviews live.

const sameId = (a, b) => String(a) === String(b);
const plain = (review) => (typeof review?.toJSON === "function" ? review.toJSON() : review);

// The duplicate-key error MongoDB raises for a second review of the same booking
// by the same person (the unique { bookingId, reviewerId } index).
const isDuplicateReview = (error) => error?.code === 11000 &&
  Boolean(error.keyPattern?.bookingId && error.keyPattern?.reviewerId);

export function reviewStore(app) {
  const { Review, Booking } = app.locals.database?.models ?? {};
  const { allocateId } = app.locals.database ?? {};

  if (Review) {
    return {
      persistent: true,
      async findByReviewer(bookingId, reviewerId) {
        return plain(await Review.findOne({ bookingId: Number(bookingId), reviewerId })) ?? null;
      },
      async receivedBy(userId) {
        return (await Review.find({ reviewedUserId: userId }).sort({ id: -1 })).map(plain);
      },
      async writtenBy(userId) {
        return (await Review.find({ reviewerId: userId }).sort({ id: 1 })).map(plain);
      },
      async forBookings(bookingIds) {
        if (bookingIds.length === 0) return [];
        return (await Review.find({ bookingId: { $in: bookingIds } }).sort({ id: 1 })).map(plain);
      },
      // The saved review, or null if this person already reviewed this booking.
      async create(fields) {
        try {
          return plain(await Review.create({ id: await allocateId("review"), ...fields }));
        } catch (error) {
          if (isDuplicateReview(error)) return null;
          throw error;
        }
      },
      // Completed rentals come from the stored bookings once those are in MongoDB.
      async completedRentals(user) {
        if (!Booking) return user.completedRentals ?? null;
        return Booking.countDocuments({ status: "completed", $or: [{ ownerId: user.id }, { borrowerId: user.id }] });
      },
    };
  }

  const load = () => app.locals.mockDataStore.load();
  return {
    persistent: false,
    async findByReviewer(bookingId, reviewerId) {
      const { reviews } = await load();
      return reviews.find((review) => sameId(review.bookingId, bookingId) && sameId(review.reviewerId, reviewerId)) ?? null;
    },
    async receivedBy(userId) {
      const { reviews } = await load();
      return reviews.filter((review) => sameId(review.reviewedUserId, userId)).sort((a, b) => b.id - a.id);
    },
    async writtenBy(userId) {
      const { reviews } = await load();
      return reviews.filter((review) => sameId(review.reviewerId, userId));
    },
    async forBookings(bookingIds) {
      const { reviews } = await load();
      return reviews.filter((review) => bookingIds.some((id) => sameId(id, review.bookingId)));
    },
    async create(fields) {
      const { reviews } = await load();
      if (reviews.some((review) => sameId(review.bookingId, fields.bookingId) && sameId(review.reviewerId, fields.reviewerId))) {
        return null;
      }
      const review = { id: reviews.reduce((max, item) => Math.max(max, item.id), 0) + 1, ...fields };
      reviews.push(review);
      return review;
    },
    async completedRentals(user) {
      return user.completedRentals ?? null;
    },
  };
}
