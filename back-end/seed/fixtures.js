// Synthetic, password-free demo data. Feature owners maintain their records here
// alongside their real schemas; this file is never loaded by normal startup.
export function demoFixtures() {
  return {
    users: [
      { id: "owner-1", kind: "demo", name: "Demo item owner", displayName: "Demo item owner", campusArea: "Washington Square", emailVerified: false, authVersion: 0 },
      { id: "student-2", kind: "demo", name: "Demo borrower", displayName: "Demo borrower", campusArea: "Washington Square", emailVerified: false, authVersion: 0 },
    ],
    listings: [{
      id: 1, ownerId: "owner-1", title: "Desk lamp", category: "Study supplies",
      description: "Adjustable desk lamp (demo).", price: 5,
      image: "/listing-images/placeholder.png", rentalTerms: "Return clean.", status: "published",
    }],
    rentals: [{
      id: 101, listingId: 1, ownerId: "owner-1", borrowerId: "student-2",
      startDate: "2026-11-01", endDate: "2026-11-03", status: "completed", totalPrice: 10,
      terms: { pricePerDay: 5, rentalTerms: "Return clean.", message: "Demo rental." },
      extensionRequest: null, extensionSequence: 0, createdAt: "2026-10-30",
    }],
    conversations: [{
      id: 1, listingId: 1, participantIds: ["owner-1", "student-2"],
      messages: [{ id: 1, senderId: "owner-1", type: "text", text: "The lamp is available.", reference: { type: "listing", id: 1 }, sentAt: "2026-10-30T09:00:00Z" }],
    }],
    reviews: [{
      id: 1, bookingId: 101, reviewerId: "student-2", reviewedUserId: "owner-1",
      communicationRating: 5, itemCareRating: 5, overallRating: 5,
      comment: "Easy pickup (demo).", createdAt: "2026-11-04",
    }],
    itemRequests: [{
      id: 1, requesterId: "student-2", itemName: "Desk lamp", neededBy: "2026-11-01",
      neededUntil: "2026-11-03", approximateArea: "Library", targetPrice: 5,
      details: "For studying (demo).", status: "closed", createdAt: "2026-10-29T09:00:00Z",
      responses: [{ responderId: "owner-1", conversationId: 1, messageIds: [1] }],
    }],
    quickBorrowRequests: [{
      id: 1, requesterId: "student-2", itemName: "Charger", neededBy: "2026-11-05",
      neededTime: "14:00", borrowDuration: "Two hours", approximateArea: "Library",
      details: "Forgot mine (demo).", status: "open", createdAt: "2026-11-04T09:00:00Z",
    }],
    // Personal saves/read markers start empty so normal reseeding cannot undo a
    // student's removal of a save or marking a notification unread.
    savedItems: [],
    notificationReads: [],
    reports: [],
  };
}
