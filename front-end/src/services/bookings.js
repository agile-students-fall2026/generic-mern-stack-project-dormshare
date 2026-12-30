// Booking helpers for pages that read the shared cache: lookups, rules about who
// may do what, and display formatting. Every change goes through the API
// (bookingsApi.js, #93-#111), and since #211 chat offers create server bookings
// too, so nothing changes bookings only in this browser any more (#219).
import { itemConditions } from '../data/options.js'
import {
  CURRENT_USER_ID,
  getListings,
  getRental,
  getRentals,
  getUser,
} from './mockDataService.js'

// TODO: replace with the signed-in user from Context once #49 lands.
export { CURRENT_USER_ID, getUser }

// Route params are strings and mock IDs are numbers, so compare as strings.
const sameId = (a, b) => String(a) === String(b)

export const getListing = (id) =>
  getListings().find((listing) => sameId(listing.id, id))
export const getBooking = (id) => getRental(id)

export const getIncomingRequests = (ownerId) =>
  getRentals().filter(
    (rental) => sameId(rental.ownerId, ownerId) && rental.status === 'requested',
  )

// Photos uploaded by owners (#290) are random-named WebP files served by the back-end.
const UPLOADED_PHOTO = /^\/uploads\/listings\/[0-9a-f]{32}\.webp$/

export function listingImage(id) {
  const image = getListing(id)?.image
  if (typeof image !== 'string' || !image.trim()) return '/listing-images/placeholder.png'

  try {
    if (image.startsWith('/listing-images/') || UPLOADED_PHOTO.test(image)) {
      const local = new URL(image, 'https://dormshare.invalid')
      if (
        local.origin === 'https://dormshare.invalid' &&
        (local.pathname.startsWith('/listing-images/') || UPLOADED_PHOTO.test(local.pathname))
      ) return image
    } else if (/^https:\/\//i.test(image)) {
      const remote = new URL(image)
      if (remote.protocol === 'https:' && !remote.username && !remote.password) return image
    }
  } catch {
    // Unsupported or malformed sources use the same local fallback as missing photos.
  }
  return '/listing-images/placeholder.png'
}

export function countDays(startDate, endDate) {
  return Math.round((new Date(endDate) - new Date(startDate)) / 86400000)
}

// Price per day agreed for this booking, falling back to the listing price.
export function dailyRate(booking) {
  return booking.terms?.pricePerDay ?? getListing(booking.listingId)?.price ?? 0
}

// Round to whole cents so decimal prices don't leave floating-point tails.
export const roundCents = (amount) => Math.round(amount * 100) / 100

// Dollar amount for display, always with two decimals: 38.4 -> "$38.40".
export const formatMoney = (amount) => `$${roundCents(amount).toFixed(2)}`

// Extra cost of moving a booking's return date to newEndDate.
export function extensionCost(booking, newEndDate) {
  return roundCents(Math.max(0, countDays(booking.endDate, newEndDate)) * dailyRate(booking))
}

export const getExtensionRequests = (ownerId) =>
  getRentals().filter(
    (rental) =>
      sameId(rental.ownerId, ownerId) &&
      rental.status === 'extension_requested' &&
      Boolean(rental.extensionRequest?.newEndDate),
  )

// Today as YYYY-MM-DD in the viewer's local time.
export const todayISO = () => new Date().toLocaleDateString('en-CA')
// Workflow status uses the server's UTC day in every view. Date fields stay local.
const statusTodayISO = () => new Date().toISOString().slice(0, 10)

// Overdue is derived, never stored (#56): an item that was picked up
// (active or waiting on an extension) and is past its return date.
export function isOverdue(booking, today = statusTodayISO()) {
  return ['active', 'extension_requested'].includes(booking.status) && booking.endDate < today
}

// Status to show in the UI: the stored status, or "overdue" when derived.
export const displayStatus = (booking, today = statusTodayISO()) =>
  isOverdue(booking, today) ? 'overdue' : booking.status

// Bookings can be cancelled before pickup (#56). The borrower can withdraw a
// request; once confirmed, either person can cancel. Owners decline requests instead.
export function canCancel(booking, userId) {
  if (!booking) return false
  const isBorrower = sameId(booking.borrowerId, userId)
  const isOwner = sameId(booking.ownerId, userId)
  if (booking.status === 'requested') return isBorrower
  if (booking.status === 'confirmed') return isBorrower || isOwner
  return false
}

export function formatDate(isoDate) {
  return new Date(isoDate).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

// Pickup and return (#54): the borrower confirms pickup of a confirmed booking and
// the owner confirms the return of an active one. The server records the checks (#209).
// Shared with the server's checks (#209).
export const ITEM_CONDITIONS = itemConditions

export const canConfirmPickup = (booking, userId) =>
  Boolean(booking) && booking.status === 'confirmed' && sameId(booking.borrowerId, userId)

export const canConfirmReturn = (booking, userId) =>
  Boolean(booking) && ['active', 'extension_requested'].includes(booking.status) && sameId(booking.ownerId, userId)
