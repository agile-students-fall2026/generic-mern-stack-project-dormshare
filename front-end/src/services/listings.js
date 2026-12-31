import { api } from './api.js'
import { cacheListing, cacheOwnerListings, evictListing, getListings } from './mockDataService.js'

export function getPublishedListings() {
  return getListings().filter((listing) => listing.status === 'published')
}

export async function getMyListings() {
  return cacheOwnerListings(await api('/listings/mine'))
}

export async function createListing(details) {
  return cacheListing(await api('/listings', { method: 'POST', body: details }))
}

export async function updateListing(id, details) {
  return cacheListing(await api(`/listings/${encodeURIComponent(id)}`, { method: 'PUT', body: details }))
}

export async function updateListingStatus(id, status) {
  return cacheListing(await api(`/listings/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: { status } }))
}

// Photos are optional and sent after the listing details are saved (#290).
export async function uploadListingPhoto(id, file) {
  const body = new FormData()
  body.set('photo', file)
  return cacheListing(await api(`/listings/${encodeURIComponent(id)}/photo`, { method: 'PUT', body }))
}

export async function removeListingPhoto(id) {
  return cacheListing(await api(`/listings/${encodeURIComponent(id)}/photo`, { method: 'DELETE' }))
}

export async function updateListingAvailability(id, unavailableDates) {
  return cacheListing(await api(`/listings/${encodeURIComponent(id)}/availability`, {
    method: 'PUT', body: { unavailableDates },
  }))
}

export async function deleteListing(id) {
  await api(`/listings/${encodeURIComponent(id)}`, { method: 'DELETE' })
  evictListing(id)
}
