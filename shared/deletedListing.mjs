// Only terminal bookings may keep a title after their listing is removed.
export const terminalRentalStatuses = ['completed', 'declined', 'cancelled']
export function hasDeletedListingHistory(rental) {
  return rental?.listingDeleted === true && terminalRentalStatuses.includes(rental.status) &&
    typeof rental.listingTitle === 'string' && Boolean(rental.listingTitle.trim())
}
