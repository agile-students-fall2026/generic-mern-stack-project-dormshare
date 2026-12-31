import { setCurrentUserId } from '../src/services/mockDataService.js'
import { setSessionToken } from '../src/services/api.js'
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'
import { createTestApp as createApp, fixtureToken } from '../../back-end/test/helpers/app.js'
import { startTestServer } from '../../back-end/test/helpers/server.js'
import * as listings from '../src/services/listings.js'
import * as cache from '../src/services/mockDataService.js'
import { getListing } from '../src/services/bookings.js'
import { fetchBooking } from '../src/services/bookingsApi.js'
import { getMyRentals } from '../src/services/renterDashboard.js'
import { ApiError } from '../src/services/api.js'
import { mockResponse } from './fixtures.js'

const deferred = () => {
  let resolve
  const promise = new Promise((yes) => { resolve = yes })
  return { promise, resolve }
}

describe('Listing API integration (#108)', () => {
  const nativeFetch = globalThis.fetch
  let data
  let app
  let server
  const details = {
    title: 'Desk fan', category: 'Appliances', description: 'Small fan.',
    price: 3.5, rentalTerms: 'Return clean.',
  }

  before(async () => {
    data = mockResponse()
    app = createApp({ store: { load: async () => data } })
    setCurrentUserId('owner-1')
    setSessionToken(await fixtureToken(app, 'owner-1'))
    server = await startTestServer(app)
    globalThis.fetch = (url, options) => nativeFetch(new URL(url, server.baseUrl), options)
  })

  beforeEach(async () => {
    data = mockResponse()
    app.locals.mockDataStore.load = async () => data
    setCurrentUserId(null)
    setCurrentUserId('owner-1')
    setSessionToken(await fixtureToken(app, 'owner-1'))
    await cache.loadMockData()
  })

  after(async () => {
    setSessionToken(null)
    setCurrentUserId(null)
    globalThis.fetch = nativeFetch
    await server?.close()
  })

  function holdResponses(t, paths) {
    const responses = new Map(paths.map((path) => [path, { started: deferred(), release: deferred() }]))
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      const response = await nativeFetch(new URL(url, server.baseUrl), options)
      const held = responses.get(`${options.method} ${url}`)
      if (held) {
        held.started.resolve(response.clone())
        await held.release.promise
      }
      return response
    })
    t.after(() => { for (const held of responses.values()) held.release.resolve() })
    return (path) => responses.get(path)
  }

  it('loads owner listings from the API and preserves other owners in the cache', async () => {
    data.listings[0].title = 'Server lamp'
    const result = await listings.getMyListings()
    assert.deepEqual(result, [data.listings[0]])
    assert.equal(getListing(1).title, 'Server lamp')
    assert.equal(cache.getListings().find((listing) => listing.id === 2).ownerId, 'student-2')
  })

  it('creates a server-assigned draft visible to existing listing readers', async () => {
    const result = await listings.createListing(details)
    assert.equal(result.id, 3)
    assert.equal(result.ownerId, 'owner-1')
    assert.equal(result.status, 'draft')
    assert.deepEqual(data.listings[0], result)
    assert.deepEqual(getListing(result.id), result)
    assert.equal(listings.getPublishedListings().some((listing) => listing.id === result.id), false)
  })

  it('edits the backend listing and updates the shared client cache', async () => {
    const result = await listings.updateListing(1, details)
    assert.deepEqual(result, { ...data.listings[0], ...details })
    assert.equal(data.listings[0].title, 'Desk fan')
    assert.equal(result.ownerId, 'owner-1')
    assert.equal(result.status, 'published')
    assert.deepEqual(getListing('1'), result)
  })

  it('pauses and publishes through the API without duplicating cache records', async () => {
    const paused = await listings.updateListingStatus(1, 'paused')
    assert.equal(data.listings[0].status, 'paused')
    assert.deepEqual(getListing(1), paused)
    assert.equal(listings.getPublishedListings().some((listing) => listing.id === 1), false)
    const published = await listings.updateListingStatus(1, 'published')
    assert.equal(data.listings[0].status, 'published')
    assert.deepEqual(listings.getPublishedListings().find((listing) => listing.id === 1), published)
    assert.equal(cache.getListings().filter((listing) => listing.id === 1).length, 1)
  })

  it('removes stale catalog details when a fresh rental reports deletion', () => {
    cache.cacheListing(data.listings[0])
    cache.cacheRentals([{ ...data.rentals[5], listingTitle: 'Desk lamp', listingDeleted: true }])
    assert.equal(getListing(1), undefined)
    assert.equal(cache.getRental(data.rentals[5].id).listingTitle, 'Desk lamp')
    assert.throws(() => cache.cacheListing(data.listings[0]), /permanently deleted/)
    assert.deepEqual(cache.cacheOwnerListings([data.listings[0]]), [])
    assert.equal(getListing(1), undefined)
  })

  it('evicts a successfully deleted listing and keeps rental title history', async () => {
    data.rentals = data.rentals.filter((rental) => ['completed', 'declined', 'cancelled'].includes(rental.status))
    await listings.getMyListings()
    const other = getListing(2)
    await listings.deleteListing(1)
    assert.equal(getListing(1), undefined)
    assert.equal(data.listings.some((listing) => listing.id === 1), false)
    assert.deepEqual(getListing(2), other)
    assert.equal(cache.getRentals().find((rental) => rental.listingId === 1).listingTitle, 'Desk lamp')
    assert.equal(cache.getRentals().find((rental) => rental.listingId === 1).listingDeleted, true)
  })

  it('keeps deletion authoritative over held successful availability, owner and bootstrap responses', async (t) => {
    data.rentals = data.rentals.filter((rental) => ['completed', 'declined', 'cancelled'].includes(rental.status))
    data.listings[0].image = '/listing-images/synthetic-lamp.webp'
    // Start a fresh bootstrap while keeping the listing visible to synchronous readers.
    setCurrentUserId(null)
    setCurrentUserId('owner-1')
    for (const listing of data.listings) cache.cacheListing(listing)
    cache.cacheRentals(data.rentals)
    const held = holdResponses(t, ['PUT /api/listings/1/availability', 'GET /api/listings/mine', 'GET /api/mock-data'])
    const ranges = [{ startDate: '2098-01-10', endDate: '2098-01-15' }]
    const availability = listings.updateListingAvailability(1, ranges)
    const rejected = assert.rejects(availability, /permanently deleted/)
    const availabilityResponse = await held('PUT /api/listings/1/availability').started.promise
    assert.equal(availabilityResponse.status, 200)
    assert.deepEqual(data.listings[0].unavailableDates, ranges)
    assert.deepEqual((await availabilityResponse.json()).unavailableDates, ranges)
    const owner = listings.getMyListings()
    const bootstrap = cache.loadMockData()
    assert.equal((await held('GET /api/listings/mine').started.promise).status, 200)
    assert.equal((await held('GET /api/mock-data').started.promise).status, 200)

    let deleteStatus
    const fetchHeld = globalThis.fetch
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      const response = await fetchHeld(url, options)
      if (options.method === 'DELETE') deleteStatus = response.status
      return response
    })
    await listings.deleteListing(1)
    assert.equal(deleteStatus, 204)
    assert.equal(data.listings.some((listing) => listing.id === 1), false)
    const assertDeleted = () => {
      assert.equal(getListing(1), undefined)
      assert.equal(listings.getPublishedListings().some((listing) => listing.id === 1), false)
      assert.equal(cache.getRental(106).listingTitle, 'Desk lamp')
      assert.equal(cache.getRental(106).listingDeleted, true)
      assert.equal(getListing(2).title, 'Projector')
    }
    assertDeleted()
    held('PUT /api/listings/1/availability').release.resolve()
    await rejected
    assertDeleted()
    held('GET /api/listings/mine').release.resolve()
    assert.deepEqual(await owner, [])
    assertDeleted()
    held('GET /api/mock-data').release.resolve()
    await bootstrap
    assertDeleted()
    assert.throws(() => cache.cacheListing({ ...mockResponse().listings[0], id: '1' }), /permanently deleted/)
  })

  it('still caches a normal availability update and an update after a failed delete', async () => {
    const ranges = [{ startDate: '2098-01-10', endDate: '2098-01-15' }]
    const saved = await listings.updateListingAvailability(1, ranges)
    assert.deepEqual(saved.unavailableDates, ranges)
    assert.deepEqual(getListing(1), saved)
    await assert.rejects(listings.deleteListing(1), { name: 'ApiError', status: 409 })
    const updated = await listings.updateListingAvailability(1, [])
    assert.deepEqual(updated.unavailableDates, [])
    assert.deepEqual(getListing(1), updated)
  })

  for (const status of ['completed', 'active']) {
    it(`rejects a held ${status} booking response that predates listing deletion`, async (t) => {
      data.rentals = data.rentals.filter((rental) => ['completed', 'declined', 'cancelled'].includes(rental.status))
      const booking = data.rentals.find((rental) => rental.id === 106)
      booking.status = status
      const held = holdResponses(t, ['GET /api/bookings/106'])('GET /api/bookings/106')
      const pending = fetchBooking(106)
      const rejected = assert.rejects(pending, /permanently deleted.*refresh your rental history/)
      const response = await held.started.promise
      assert.equal(response.status, 200)
      const stale = await response.json()
      assert.equal(stale.status, status)
      assert.equal(stale.listingDeleted, undefined)
      assert.equal(stale.listingTitle, undefined)

      // The rental finishes before deletion, while its earlier HTTP response waits.
      booking.status = 'completed'
      cache.cacheRentals([booking])
      await listings.deleteListing(1)
      const history = cache.getRental(106)
      assert.equal(history.status, 'completed')
      assert.equal(history.listingDeleted, true)
      assert.equal(history.listingTitle, 'Desk lamp')
      held.release.resolve()
      await rejected
      assert.equal(getListing(1), undefined)
      assert.deepEqual(cache.getRental(106), history)
      // A fresh server history response remains usable after the stale one fails.
      assert.deepEqual(await fetchBooking(106), history)
    })

    it(`rejects held ${status} renter history before changing any cached rows`, async (t) => {
      data.rentals = data.rentals.filter((rental) => ['completed', 'declined', 'cancelled'].includes(rental.status))
      const booking = data.rentals.find((rental) => rental.id === 106)
      booking.status = status
      data.users.push({ id: 'owner-3', name: 'Another synthetic owner' })
      data.listings.push({ ...data.listings[0], id: 3, ownerId: 'owner-3' })
      data.rentals.unshift({ ...booking, id: 303, listingId: 3, ownerId: 'owner-3', status: 'completed' })
      setCurrentUserId('student-2')
      setSessionToken(await fixtureToken(app, 'student-2'))
      await cache.loadMockData()
      const held = holdResponses(t, ['GET /api/rentals/mine'])('GET /api/rentals/mine')
      const pending = getMyRentals()
      const rejected = assert.rejects(pending, /permanently deleted.*refresh your rental history/)
      const response = await held.started.promise
      assert.equal(response.status, 200)
      assert.equal((await response.json()).find((rental) => rental.id === 106).status, status)

      // The owner deletes through a separate session while the borrower's request waits.
      booking.status = 'completed'
      const deletion = await nativeFetch(`${server.baseUrl}/api/listings/1`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${await fixtureToken(app, 'owner-1')}` },
      })
      assert.equal(deletion.status, 204)
      const history = await fetchBooking(106)
      assert.equal(history.status, 'completed')
      assert.equal(history.listingDeleted, true)
      assert.equal(history.listingTitle, 'Desk lamp')
      cache.updateRental(303, { totalPrice: 999 })
      const before = { listings: cache.getListings(), rentals: cache.getRentals() }
      held.release.resolve()
      await rejected
      assert.deepEqual({ listings: cache.getListings(), rentals: cache.getRentals() }, before)
      const fresh = await getMyRentals()
      assert.deepEqual(fresh.find((rental) => rental.id === 106), history)
      assert.equal(cache.getRental(106).listingDeleted, true)
    })
  }

  for (const change of ['identity', 'session', 'identity round trip']) {
    for (const operation of ['availability', 'owner', 'delete']) {
      it(`rejects a held ${operation} response after a ${change} change`, async (t) => {
        data.rentals = data.rentals.filter((rental) => ['completed', 'declined', 'cancelled'].includes(rental.status))
        const path = operation === 'owner' ? 'GET /api/listings/mine'
          : operation === 'delete' ? 'DELETE /api/listings/1' : 'PUT /api/listings/1/availability'
        const held = holdResponses(t, [path])(path)
        const pending = operation === 'owner' ? listings.getMyListings()
          : operation === 'delete' ? listings.deleteListing(1) : listings.updateListingAvailability(1, [])
        const rejected = assert.rejects(pending, /session changed/i)
        const response = await held.started.promise
        assert.equal(response.status, operation === 'delete' ? 204 : 200)
        if (change === 'session') setSessionToken(await fixtureToken(app, 'student-2'))
        else {
          setCurrentUserId('student-2')
          assert.deepEqual(cache.getListings(), [])
          if (change === 'identity round trip') setCurrentUserId('owner-1')
        }
        // An old DELETE must not evict or tombstone a current identity's fresh record.
        const current = { ...mockResponse().listings[1], id: 1, title: 'Current identity listing' }
        cache.cacheListing(current)
        const before = cache.getListings()
        held.release.resolve()
        await rejected
        assert.deepEqual(cache.getListings(), before)
        cache.cacheListing({ ...current, title: 'Still current' })
        assert.equal(getListing(1).title, 'Still current')
      })
    }
  }

  it('keeps cached listings and rentals when deletion is blocked', async () => {
    await listings.getMyListings()
    const before = { listings: cache.getListings(), rentals: cache.getRentals() }
    await assert.rejects(listings.deleteListing(1), { name: 'ApiError', status: 409 })
    assert.deepEqual({ listings: cache.getListings(), rentals: cache.getRentals() }, before)
  })

  it('removes owner listings that disappeared after a backend restart', async () => {
    const created = await listings.createListing(details)
    await listings.updateListingStatus(created.id, 'published')
    assert(listings.getPublishedListings().some((listing) => listing.id === created.id))
    const otherOwner = getListing(2)

    data = mockResponse()
    assert.deepEqual(await listings.getMyListings(), [data.listings[0]])
    assert.equal(getListing(created.id), undefined)
    assert.equal(listings.getPublishedListings().some((listing) => listing.id === created.id), false)
    assert.deepEqual(getListing(2), otherOwner)
  })

  it('clears only the current owner cache when the API returns no listings', async () => {
    await listings.getMyListings()
    const otherOwner = getListing(2)
    data.listings = data.listings.filter((listing) => listing.ownerId !== 'owner-1')

    assert.deepEqual(await listings.getMyListings(), [])
    assert.deepEqual(cache.getListingsForOwner('owner-1'), [])
    assert.deepEqual(getListing(2), otherOwner)
  })

  for (const [name, operation, status] of [
    ['invalid creation', () => listings.createListing({ ...details, title: '' }), 400],
    ['missing listing', () => listings.updateListing(999, details), 404],
    ["another owner's edit", () => listings.updateListing(2, details), 403],
    ['invalid status', () => listings.updateListingStatus(1, 'deleted'), 400],
    ["another owner's status", () => listings.updateListingStatus(2, 'paused'), 403],
  ]) {
    it(`preserves the cache and propagates API errors for ${name}`, async () => {
      const before = cache.getListings()
      await assert.rejects(operation(), (error) => error instanceof ApiError && error.status === status)
      assert.deepEqual(cache.getListings(), before)
    })
  }

  it('preserves cached records when the backend store is unavailable', async () => {
    const before = cache.getListings()
    app.locals.mockDataStore.load = async () => { throw Object.assign(new Error('private detail'), { status: 503 }) }
    for (const operation of [
      () => listings.getMyListings(),
      () => listings.createListing(details),
      () => listings.updateListing(1, details),
      () => listings.updateListingStatus(1, 'paused'),
    ]) {
      await assert.rejects(operation(), { name: 'ApiError', status: 503, message: 'Mock data is not configured.' })
    }
    assert.deepEqual(cache.getListings(), before)
  })

  it('does not change the cache when a network request fails', async (t) => {
    const before = cache.getListings()
    t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline') })
    await assert.rejects(listings.createListing(details), { name: 'ApiError', status: 0 })
    assert.deepEqual(cache.getListings(), before)
  })

  it('clones cache inputs and outputs and replaces string-equivalent IDs', () => {
    const record = { ...data.listings[0], id: 99, title: 'Cached item' }
    const result = cache.cacheListing(record)
    record.title = 'Changed input'
    result.title = 'Changed output'
    assert.equal(getListing(99).title, 'Cached item')
    cache.cacheListing({ ...record, id: '99', title: 'Updated item' })
    assert.equal(getListing(99).title, 'Updated item')
    assert.equal(cache.getListings().filter((listing) => String(listing.id) === '99').length, 1)
  })

  it('clones a full owner refresh and replaces reused IDs without removing unrelated items', () => {
    const unrelated = { ...data.listings[1], id: 42 }
    cache.cacheListing(unrelated)
    cache.cacheListing({ ...data.listings[1], id: '2' })
    const record = { ...data.listings[0], id: 2, title: 'Returned owner listing' }
    const result = cache.cacheOwnerListings([record])
    record.title = 'Changed input'
    result[0].title = 'Changed output'

    assert.equal(getListing(2).title, 'Returned owner listing')
    assert.equal(getListing(2).ownerId, 'owner-1')
    assert.equal(cache.getListings().filter((listing) => String(listing.id) === '2').length, 1)
    assert.deepEqual(getListing(42), unrelated)
  })
})
