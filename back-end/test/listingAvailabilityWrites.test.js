import assert from 'node:assert/strict';
import express from 'express';
import { Mongoose, Types } from 'mongoose';
import { describe, it } from 'mocha';
import { listingSchema } from '../models/listing.js';
import { databaseBookings } from '../routes/bookings.js';
import { ownerListingsRouter } from '../routes/ownerListings.js';
import { errorHandler } from '../middleware/errorHandler.js';
import { startTestServer } from './helpers/server.js';

const block = { startDate: '2098-01-10', endDate: '2098-01-15' };
const details = { title: 'Updated lamp', category: 'Study supplies', description: 'Still adjustable.', price: 7, rentalTerms: 'Return clean.' };

// Exercise actual Mongoose hydration, defaults, query casting and update generation.
// Only native collection I/O is synthetic, so this test cannot reach Atlas.
describe('Legacy listing writes preserve newer availability (#302)', () => {
  for (const [label, method, path, body, expected] of [
    ['details', 'PUT', '/1', details, details],
    ['status', 'PATCH', '/1/status', { status: 'paused' }, { status: 'paused' }],
    ['photo upload', 'PUT', '/1/photo', null, { image: '/uploads/listings/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.webp' }],
    ['photo removal', 'DELETE', '/1/photo', null, { image: '/listing-images/placeholder.png' }],
  ]) {
    it(`keeps a committed date block when an earlier-loaded ${label} request finishes`, async () => {
      const Listing = new Mongoose().model('Listing302Writes', listingSchema);
      let stored = {
        _id: new Types.ObjectId(), __v: 0, id: 1, ownerId: 'owner-1',
        title: 'Lamp', category: 'Study supplies', description: 'Adjustable.', price: 5,
        image: '/listing-images/placeholder.png', rentalTerms: 'Return clean.', status: 'published',
      };
      assert.equal(Object.hasOwn(stored, 'unavailableDates'), false, 'start with a genuinely legacy record');
      const ordinaryWrites = [];
      const apply = (update) => {
        Object.assign(stored, update.$set ?? {});
        for (const [key, amount] of Object.entries(update.$inc ?? {})) stored[key] = (stored[key] ?? 0) + amount;
      };
      const session = { syntheticTransaction: true };
      const store = databaseBookings({ models: { Listing } }, null, session);
      Listing.collection.findOneAndUpdate = async (filter, update, options) => {
        assert.equal(filter.ownerId, 'owner-1');
        if (Object.hasOwn(update.$set ?? {}, 'unavailableDates')) {
          assert.deepEqual(options.session, session, 'owner blocks keep their transaction session');
        } else ordinaryWrites.push(update);
        apply(update);
        return { ...stored };
      };
      Listing.collection.updateOne = async (_filter, update) => {
        ordinaryWrites.push(update);
        apply(update);
        return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
      };
      Listing.collection.findOne = async () => {
        const earlier = { ...stored };
        // Commit availability after the ordinary route's database snapshot, but
        // before that route completes its own update. It still hydrates [] from
        // the earlier record. The later write must not send that stale default.
        await store.setAvailability(1, 'owner-1', [block]);
        return earlier;
      };
      const app = express();
      app.locals.database = { models: { Listing } };
      app.locals.listingPhotos = { save: async () => '/uploads/listings/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.webp', remove: async () => {} };
      app.use(express.json());
      app.use((request, _response, next) => {
        request.currentUserId = request.authenticatedUserId = 'owner-1';
        next();
      });
      app.use('/api/listings', ownerListingsRouter);
      app.use(errorHandler);
      const server = await startTestServer(app);
      try {
        let payload, headers;
        if (label === 'photo upload') {
          payload = new FormData();
          payload.set('photo', new Blob(['Synthetic photo bytes'], { type: 'image/jpeg' }), 'photo.jpg');
        } else if (body) {
          headers = { 'Content-Type': 'application/json' };
          payload = JSON.stringify(body);
        }
        const response = await fetch(`${server.baseUrl}/api/listings${path}`, { method, headers, body: payload });
        assert.equal(response.status, 200);
        const returned = await response.json();
        assert.deepEqual(stored.unavailableDates.map(({ startDate, endDate }) => ({ startDate, endDate })), [block], 'stored owner block survives stale ordinary write');
        assert.deepEqual(returned.unavailableDates, [block], 'the caller receives current availability');
        for (const [field, value] of Object.entries(expected)) assert.equal(stored[field], value);
        assert.equal(ordinaryWrites.length, 1);
        assert.equal(Object.hasOwn(ordinaryWrites[0].$set, 'unavailableDates'), false, 'ordinary fields never include a default date array');
      } finally { await server.close(); }
    });
  }
});
