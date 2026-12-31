import { api, ApiError } from './api.js'
import { cacheListing, cacheOwnerListings, evictListing, getListings, getMockDataRevision } from './mockDataService.js'

async function listingRequest(path, options) {
  const revision = getMockDataRevision()
  const result = await api(path, options)
  if (revision !== getMockDataRevision()) throw new ApiError('Session changed. Please try again.', 401)
  return result
}

export function getPublishedListings() {
  return getListings().filter((listing) => listing.status === 'published')
}

export async function getMyListings() {
  return cacheOwnerListings(await listingRequest('/listings/mine'))
}

export async function createListing(details) {
  return cacheListing(await listingRequest('/listings', { method: 'POST', body: details }))
}

export async function updateListing(id, details) {
  return cacheListing(await listingRequest(`/listings/${encodeURIComponent(id)}`, { method: 'PUT', body: details }))
}

export async function updateListingStatus(id, status) {
  return cacheListing(await listingRequest(`/listings/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: { status } }))
}

// Photos are optional and sent after the listing details are saved (#290).
export async function uploadListingPhoto(id, file) {
  const body = new FormData()
  body.set('photo', file)
  return cacheListing(await listingRequest(`/listings/${encodeURIComponent(id)}/photo`, { method: 'PUT', body }))
}

export async function removeListingPhoto(id) {
  return cacheListing(await listingRequest(`/listings/${encodeURIComponent(id)}/photo`, { method: 'DELETE' }))
}

export async function updateListingAvailability(id, unavailableDates) {
  return cacheListing(await listingRequest(`/listings/${encodeURIComponent(id)}/availability`, {
    method: 'PUT', body: { unavailableDates },
  }))
}

export async function deleteListing(id) {
  await listingRequest(`/listings/${encodeURIComponent(id)}`, { method: 'DELETE' })
  evictListing(id)
}
