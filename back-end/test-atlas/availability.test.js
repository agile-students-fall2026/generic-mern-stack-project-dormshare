import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'mocha';
import { loadEnvironment } from '../config.js';
import { atlasDatabaseName, connectDatabase } from '../database/connection.js';
import { createIdAllocator } from '../database/allocateId.js';
import { listingSchema } from '../models/listing.js';
import { bookingSchema } from '../models/booking.js';
import { bookingLockSchema } from '../models/bookingLock.js';
import { counterSchema } from '../models/counter.js';
import { userSchema } from '../models/user.js';
import { createTestApp, fixtureToken } from '../test/helpers/app.js';
import { startTestServer } from '../test/helpers/server.js';
import { mockData } from '../test/fixtures.js';

loadEnvironment({ directory: fileURLToPath(new URL('../', import.meta.url)) });

describe('Atlas owner availability (#302, explicit opt-in)', function () {
  this.timeout(60000);
  const prefix = `test302_${randomUUID().replaceAll('-', '')}`;
  const created = [];
  let connection, models, server, app;
  const afterListingRead = [];
  const testedListingSchema = listingSchema.clone();
  testedListingSchema.post('findOne', async () => {
    const work = afterListingRead.shift();
    if (work) await work();
  });
  const schemas = { Listing: testedListingSchema, Booking: bookingSchema, BookingLock: bookingLockSchema, Counter: counterSchema, User: userSchema };
  const block = { startDate: '2098-01-10', endDate: '2098-01-15' };
  const data = mockData();
  before(async () => {
    const uri = process.env.TEST_MONGODB_URI;
    if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri))) {
      throw new Error('Set TEST_MONGODB_URI to a dedicated Atlas database named dormshare_test or dormshare_test_<suffix>.');
    }
    connection = await connectDatabase({ uri });
    models = {};
    for (const [name, schema] of Object.entries(schemas)) {
      const collection = `${prefix}_${name.toLowerCase()}`;
      await connection.createCollection(collection);
      created.push(collection);
      models[name] = connection.model(`Availability302${name}`, schema, collection);
      await models[name].init();
    }
    // The allocator increments initialized sequences; it never upserts them.
    // This Counter model uses only this suite's randomly named test collection.
    await models.Counter.create({ _id: 'booking', value: 0 });
    await models.User.insertMany(['owner-1', 'student-2'].map((id) => ({ id, kind: 'demo', name: id, displayName: id, campusArea: '', emailVerified: false })));
    await models.Listing.create({ ...data.listings[0], image: '/listing-images/placeholder.png' });
    app = createTestApp({ database: { connection, models, allocateId: createIdAllocator(models.Counter) }, store: { load: async () => data } });
    // This suite verifies DB field isolation, not image processing/filesystem I/O.
    app.locals.listingPhotos = { save: async () => '/uploads/listings/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.webp', remove: async () => {} };
    server = await startTestServer(app);
  });
  after(async () => {
    try {
      await server?.close();
      if (connection) for (const collection of created) await connection.collection(collection).drop().catch((error) => {
        if (error.code !== 26) throw new Error('Could not remove an isolated availability test collection.');
      });
    } finally { await connection?.close(); }
  });
  async function api(user, method, path, body) {
    const multipart = body instanceof FormData;
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method, headers: { ...(multipart ? {} : { 'Content-Type': 'application/json' }), authorization: `Bearer ${await fixtureToken(app, user)}` },
      body: body === undefined ? undefined : multipart ? body : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }
  const set = (ranges) => api('owner-1', 'PUT', '/listings/1/availability', { unavailableDates: ranges });

  it('persists owner ranges through a fresh MongoDB connection', async () => {
    assert.equal((await set([block])).status, 200);
    const fresh = await connectDatabase({ uri: process.env.TEST_MONGODB_URI });
    try {
      const listing = await fresh.collection(`${prefix}_listing`).findOne({ id: 1 });
      assert.deepEqual(listing.unavailableDates, [block]);
    } finally { await fresh.close(); }
    assert.equal((await api('student-2', 'POST', '/bookings', { listingId: 1, ...block })).status, 409);
    assert.deepEqual((await api('student-2', 'GET', '/listings/1/availability')).body, { ranges: [{ ...block, reason: 'owner' }] });
  });

  it('preserves committed owner blocks through stale legacy details, status and photo requests', async () => {
    const photo = new FormData();
    photo.set('photo', new Blob(['Synthetic photo'], { type: 'image/jpeg' }), 'photo.jpg');
    for (const [method, path, body] of [
      ['PUT', '/listings/1', { title: 'Updated lamp', category: 'Study supplies', description: 'Test lamp.', price: 7, rentalTerms: 'Return clean.' }],
      ['PATCH', '/listings/1/status', { status: 'paused' }],
      ['PUT', '/listings/1/photo', photo],
      ['DELETE', '/listings/1/photo', undefined],
    ]) {
      await models.Listing.collection.updateOne({ id: 1 }, { $unset: { unavailableDates: '' }, $set: { status: 'published' } });
      afterListingRead.push(async () => {
        assert.equal((await set([block])).status, 200);
      });
      const result = await api('owner-1', method, path, body);
      assert.equal(result.status, 200, `${method} ${path}`);
      assert.deepEqual(result.body.unavailableDates, [block], 'response includes the current owner blocks');
      const current = await models.Listing.findOne({ id: 1 }).lean();
      assert.deepEqual(current.unavailableDates, [block], 'stale legacy fields never overwrite the block');
    }
    await models.Listing.updateOne({ id: 1 }, { $set: { status: 'published' } });
  });

  it('serializes competing owner blocks and confirmations on the same Listing lock', async () => {
    await set([]);
    const pending = await api('student-2', 'POST', '/bookings', { listingId: 1, ...block });
    assert.equal(pending.status, 201);
    const results = await Promise.all([
      set([block]), api('owner-1', 'PATCH', `/bookings/${pending.body.id}/status`, { status: 'confirmed' }),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
    const listing = await models.Listing.findOne({ id: 1 }).lean();
    const booking = await models.Booking.findOne({ id: pending.body.id }).lean();
    assert.equal(listing.unavailableDates.length > 0 && booking.status === 'confirmed', false);
  });
});
