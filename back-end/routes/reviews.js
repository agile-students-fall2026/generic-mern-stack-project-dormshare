
// Reviews and reputation (#96). With the shared database (#216), reviews are stored
// through the Review model (models/review.js) and bookings come from the Booking
// stores in routes/bookings.js; fixture tests without a database use the shared
// mock data store. See services/reviews.js.
import { Router } from "express";
import { requireUser } from "../middleware/currentUser.js";
import { REVIEW_COMMENT_LIMIT } from "../models/review.js";
import { reviewStore } from "../services/reviews.js";
import { bookingStore } from "./bookings.js";

export const reviewsRouter = Router();

const sameId = (a, b) => String(a) === String(b);
const fail = (res, status, error) => res.status(status).json({ error });

const isParticipant = (rental, userId) =>
  sameId(rental.ownerId, userId) || sameId(rental.borrowerId, userId);

const validBookingId = (id) =>
  (Number.isSafeInteger(id) && id > 0) ||
  (typeof id === "string" && /^[1-9]\d*$/.test(id) &&
    Number.isSafeInteger(Number(id)));

const findRental = async (app, id) =>
  (validBookingId(id) ? (await bookingStore(app)).find(id) : null);

// Public profiles must not expose private registered-account details: only the ID,
// a display name (registered students show as "DormShare student") and the number
// of completed rentals.
async function publicUser(user, reviews) {
  const completedRentals = await reviews.completedRentals(user);
  return {
    id: user.id,
    name: user.kind === "registered" || user.id.startsWith("account-") ? "DormShare student" : user.name,
    ...(completedRentals == null ? {} : { completedRentals }),
  };
}

// Public reputation and reviews received by a user.
reviewsRouter.get("/users/:id/reputation", async (request, response) => {
  // Persisted accounts come from the public User directory (only id and display
  // name), never the private User document; fixtures come from the shared store.
  const { accounts, mockDataStore } = request.app.locals;
  const user = accounts.persistent
    ? (await accounts.directory([String(request.params.id)]))[0]
    : (await mockDataStore.load()).users.find((item) => sameId(item.id, request.params.id));

  if (!user) return fail(response, 404, "User not found.");

  const reviews = reviewStore(request.app);
  const received = await reviews.receivedBy(user.id);
  const total = received.reduce((sum, review) => sum + review.overallRating, 0);

  // Each review carries its author's public name, so the page can show it without
  // the bootstrap's user list, which signed-out visitors no longer get (#219).
  const reviewerIds = [...new Set(received.map((review) => String(review.reviewerId)))];
  const authors = accounts.persistent
    ? await accounts.directory(reviewerIds)
    : (await mockDataStore.load()).users.filter((item) => reviewerIds.includes(String(item.id)));
  const names = new Map(authors.map((author) => [String(author.id),
    author.kind === "registered" || String(author.id).startsWith("account-") ? "DormShare student" : author.name]));

  response.json({
    user: await publicUser(user, reviews),
    reviews: received.map((review) => ({ ...review, reviewerName: names.get(String(review.reviewerId)) ?? null })),
    averageRating: received.length ? total / received.length : null,
  });
});

// The current user's submitted review for a booking, or null.
reviewsRouter.get("/bookings/:id/review", requireUser, async (request, response) => {
  const rental = await findRental(request.app, request.params.id);

  if (!rental) return fail(response, 404, "Booking not found.");
  if (!isParticipant(rental, request.currentUserId)) {
    return fail(response, 403, "You are not part of this booking.");
  }

  response.json(await reviewStore(request.app).findByReviewer(rental.id, request.currentUserId));
});

// Submit one review per participant for a completed booking. The body is validated
// before anything is written; the database's unique { bookingId, reviewerId } index
// makes a second review (two tabs, a double click) fail with 409.
reviewsRouter.post("/reviews", requireUser, async (request, response) => {
  const {
    bookingId, communicationRating, itemCareRating, overallRating, comment = "",
  } = request.body ?? {};

  if (!validBookingId(bookingId)) {
    return fail(response, 400, "A valid bookingId is required.");
  }

  const ratings = [communicationRating, itemCareRating, overallRating];
  if (ratings.some((rating) =>
    !Number.isInteger(rating) || rating < 1 || rating > 5
  )) {
    return fail(response, 400, "Select a rating from 1 to 5 for each category.");
  }

  if (typeof comment !== "string" || comment.trim().length > REVIEW_COMMENT_LIMIT) {
    return fail(response, 400, `Written feedback must be ${REVIEW_COMMENT_LIMIT} characters or less.`);
  }

  const rental = await findRental(request.app, bookingId);
  const reviewerId = request.currentUserId;

  if (!rental) return fail(response, 404, "Booking not found.");
  if (!isParticipant(rental, reviewerId)) {
    return fail(response, 403, "You are not part of this booking.");
  }
  if (rental.status !== "completed") {
    return fail(response, 409, "Only completed rentals can be reviewed.");
  }

  const review = await reviewStore(request.app).create({
    bookingId: rental.id,
    reviewerId,
    reviewedUserId: sameId(rental.ownerId, reviewerId) ? rental.borrowerId : rental.ownerId,
    communicationRating,
    itemCareRating,
    overallRating,
    comment: comment.trim(),
    createdAt: new Date().toISOString().slice(0, 10),
  });

  if (!review) return fail(response, 409, "You have already reviewed this participant.");
  response.status(201).json(review);
});
