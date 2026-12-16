import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'mocha';
import mongoose from 'mongoose';
import { listingSchema } from '../models/listing.js';
import { mockBookings, databaseBookings } from '../routes/bookings.js';
import { createTestApp, fixtureToken } from './helpers/app.js';
import { startTestServer } from './helpers/server.js';
import { mockData } from './fixtures.js';

const block = { startDate: '2098-01-10', endDate: '2098-01-15' };
const booking = (changes = {}) => ({ id: 102, listingId: 1, ownerId: 'owner-1', borrowerId: 'student-2',
  startDate: '2098-01-20', endDate: '2098-01-25', status: 'confirmed', totalPrice: 25,
  terms: { pricePerDay: 5 }, extensionRequest: null, ...changes });

describe('Listing date availability (#302)', () => {
  let data, app, server;
  beforeEach(async () => {
    data = mockData();
    app = createTestApp({ store: { load: async () => data } });
    server = await startTestServer(app);
  });
  afterEach(async () => server?.close());
  async function api(method, path, body, user = 'owner-1') {
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...(user ? { authorization: `Bearer ${await fixtureToken(app, user)}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json(), cache: response.headers.get('cache-control') };
  }
  const set = (ranges, user) => api('PUT', '/listings/1/availability', { unavailableDates: ranges }, user);
  const request = (startDate, endDate) => api('POST', '/bookings', { listingId: 1, startDate, endDate }, 'student-2');

  it('saves, merges and removes only the owner’s ranges; public reads expose dates only', async () => {
    assert.equal((await set([block, { startDate: '2098-01-14', endDate: '2098-01-16' }])).status, 200);
    const ranges = [{ startDate: block.startDate, endDate: '2098-01-16' }];
    assert.deepEqual((await api('GET', '/listings/mine')).body[0].unavailableDates, ranges);
    data.rentals.push(booking());
    const publicView = await api('GET', '/listings/1/availability', undefined, null);
    assert.equal(publicView.status, 200);
    assert.equal(publicView.cache, 'no-store');
    assert.deepEqual(publicView.body, { ranges: [{ ...ranges[0], reason: 'owner' }, { startDate: '2098-01-20', endDate: '2098-01-25', reason: 'booked' }] });
    assert.equal((await set([])).status, 200);
    assert.deepEqual(data.listings[0].unavailableDates, []);
  });

  it('rejects outsiders, anonymous callers and unpublished public availability', async () => {
    assert.equal((await set([block], 'student-2')).status, 403);
    assert.equal((await set([block], null)).status, 401);
    assert.equal(data.listings[0].unavailableDates, undefined);
    data.listings[0].status = 'paused';
    assert.equal((await api('GET', '/listings/1/availability', undefined, null)).status, 404);
    assert.equal((await api('GET', '/listings/not-an-id/availability', undefined, null)).status, 404);
  });

  it('validates calendar dates, ordering, limits and unknown fields before writing', async () => {
    for (const ranges of [null, {}, [null], [{ ...block, startDate: '2098-02-30' }], [{ ...block, endDate: block.startDate }], [{ ...block, endDate: '2098-01-01' }], [{ ...block, ownerId: 'fake' }], Array(101).fill(block)]) {
      assert.equal((await set(ranges)).status, 400, JSON.stringify(ranges));
    }
    assert.equal((await api('PUT', '/listings/1/availability', { unavailableDates: [], status: 'published' })).status, 400);
    assert.equal(data.listings[0].unavailableDates, undefined);
  });

  it('blocks crossing, contained and containing requests but permits both adjacent boundaries', async () => {
    await set([block]);
    for (const [start, end] of [['2098-01-09', '2098-01-11'], ['2098-01-11', '2098-01-12'], ['2098-01-01', '2098-01-20']]) {
      assert.equal((await request(start, end)).status, 409);
    }
    assert.equal((await request('2098-01-09', '2098-01-10')).status, 201);
    assert.equal((await request('2098-01-15', '2098-01-16')).status, 201);
  });

  it('keeps pending/cancelled/declined dates free; confirmed, active and extension requests block', async () => {
    for (const status of ['requested', 'cancelled', 'declined', 'completed']) data.rentals.push(booking({ id: data.rentals.length + 102, status }));
    assert.deepEqual((await api('GET', '/listings/1/availability')).body.ranges, []);
    assert.equal((await set([{ startDate: '2098-01-20', endDate: '2098-01-25' }])).status, 200);
    await set([]);
    for (const status of ['confirmed', 'active', 'extension_requested']) {
      data.rentals.push(booking({ status }));
      assert.equal((await set([{ startDate: '2098-01-21', endDate: '2098-01-22' }])).status, 409);
      assert.equal((await api('GET', '/listings/1/availability')).body.ranges[0].reason, 'booked');
      data.rentals.pop();
    }
  });

  it('rechecks owner blocks when confirming a previously submitted request', async () => {
    const pending = await request('2098-01-10', '2098-01-13');
    assert.equal(pending.status, 201);
    await set([block]);
    assert.equal((await api('PATCH', `/bookings/${pending.body.id}/status`, { status: 'confirmed' })).status, 409);
    assert.equal(data.rentals.at(-1).status, 'requested');
  });

  it('blocks accepted chat offers without changing the offer or creating a booking', async () => {
    const offer = await api('POST', '/conversations/1/offers', { ...block, totalPrice: 25 }, 'student-2');
    assert.equal(offer.status, 201);
    await set([block]);
    const before = data.rentals.length;
    assert.equal((await api('POST', `/conversations/1/offers/${offer.body.id}/accept`, {})).status, 409);
    assert.equal(data.rentals.length, before);
    assert.equal(data.conversations[0].messages.at(-1).status, 'pending');
  });

  it('rejects extension requests and approvals into owner-blocked extra days', async () => {
    const rental = booking({ status: 'active', startDate: '2098-01-05', endDate: block.startDate });
    data.rentals.push(rental);
    assert.equal((await set([block])).status, 200);
    assert.equal((await api('POST', '/bookings/102/extensions', { newEndDate: '2098-01-11' }, 'student-2')).status, 409);
    await set([]);
    assert.equal((await api('POST', '/bookings/102/extensions', { newEndDate: '2098-01-11' }, 'student-2')).status, 201);
    assert.equal((await set([block])).status, 200);
    assert.equal((await api('PATCH', '/bookings/102/extensions', { approve: true })).status, 409);
    assert.equal(rental.endDate, block.startDate);
  });

  it('serializes an owner block against a simultaneous confirmation', async () => {
    const pending = await request(block.startDate, block.endDate);
    const results = await Promise.all([
      set([block]), api('PATCH', `/bookings/${pending.body.id}/status`, { status: 'confirmed' }),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
    assert.equal(data.rentals.at(-1).status === 'confirmed' && (data.listings[0].unavailableDates?.length ?? 0) > 0, false);
  });
});

describe('Persistent availability contract', () => {
  it('uses the transaction session for listing reads and validates availability writes', async () => {
    const session = {}, calls = [];
    const Listing = {
      findOne(filter, _projection, options) {
        calls.push(['read', filter, options]);
        return { lean: async () => ({ id: 1, unavailableDates: [block] }) };
      },
      findOneAndUpdate(filter, update, options) { calls.push(['write', filter, update, options]); return Promise.resolve({ id: 1 }); },
    };
    const store = databaseBookings({ models: { Listing } }, null, session);
    assert.equal(await store.hasOverlap({ listingId: 1, startDate: '2098-01-11', endDate: '2098-01-12' }), true);
    await store.setAvailability(1, 'owner-1', [block]);
    assert.equal(calls[0][2].session, session);
    assert.equal(calls[1][3].session, session);
    assert.equal(calls[1][3].runValidators, true);
    assert.deepEqual(calls[1][1], { id: 1, ownerId: 'owner-1' });
  });

  it('validates stored ranges with Mongoose and defaults existing listings to no blocks', async () => {
    const Listing = mongoose.models.Availability302 ?? mongoose.model('Availability302', listingSchema);
    const details = { ...mockData().listings[0], image: '/listing-images/placeholder.png' };
    assert.deepEqual(new Listing(details).unavailableDates.toObject(), []);
    await new Listing({ ...details, unavailableDates: [block] }).validate();
    await assert.rejects(new Listing({ ...details, unavailableDates: [{ ...block, endDate: '2098-02-30' }] }).validate());
    const store = mockBookings({ listings: [details], rentals: [] });
    assert.equal(await store.hasOverlap({ listingId: 1, ...block }), false);
  });
});
