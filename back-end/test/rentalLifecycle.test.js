import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'mocha';
import { createTestApp, fixtureToken } from './helpers/app.js';
import { startTestServer } from './helpers/server.js';
import { ownerRentalDisplayStatus } from '../routes/ownerDashboard.js';
import { mockData } from './fixtures.js';

// Real HTTP routes and local data cover the boundaries between rental workflows.
describe('Rental lifecycle seams', () => {
  let data, app, server;
  const owner = 'owner-1', borrower = 'student-2';
  const dates = { startDate: '2099-06-01', endDate: '2099-06-03' };
  beforeEach(async () => {
    data = mockData(); data.rentals = [];
    app = createTestApp({ store: { load: async () => data } });
    server = await startTestServer(app);
  });
  afterEach(async () => { await server.close(); });
  async function api(user, method, path, body) {
    const response = await fetch(`${server.baseUrl}/api${path}`, {
      method, headers: { authorization: `Bearer ${await fixtureToken(app, user)}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }
  async function request() {
    const response = await api(borrower, 'POST', '/bookings', { listingId: 1, ...dates });
    assert.equal(response.status, 201); return response.body;
  }
  const counter = (sourceRequestId, changes = {}) => api(owner, 'POST', '/conversations/1/offers', { ...dates, totalPrice: 8, sourceRequestId, ...changes });
  const accept = (offer) => api(borrower, 'POST', `/conversations/1/offers/${offer.id}/accept`);

  it('confirms only the explicit request in place, including changed dates', async () => {
    const source = await request(), unrelated = await request();
    const offer = await counter(source.id, { endDate: '2099-06-04' });
    assert.equal(offer.status, 201); assert.equal(offer.body.sourceRequestId, source.id);
    const result = await accept(offer.body);
    assert.equal(result.status, 201);
    assert.equal(result.body.booking.id, source.id);
    assert.equal(result.body.booking.status, 'confirmed');
    assert.equal(result.body.booking.totalPrice, 8);
    assert.equal(result.body.booking.endDate, '2099-06-04');
    assert.equal(result.body.booking.createdAt, source.createdAt);
    assert.equal(data.rentals.length, 2);
    assert.deepEqual((await api(owner, 'GET', '/bookings/requests')).body.map(row => row.id), [unrelated.id]);
    assert.equal((await accept(offer.body)).status, 409);
  });
  it('keeps the original request terms and message when the listing changes before acceptance', async () => {
    const source = await request();
    data.rentals[0].terms.message = 'Please include the cable.';
    const terms = structuredClone(data.rentals[0].terms);
    const offer = await counter(source.id);
    Object.assign(data.listings[0], { price: 50, rentalTerms: 'New listing terms.' });
    const result = await accept(offer.body);
    assert.equal(result.status, 201);
    assert.deepEqual(result.body.booking.terms, terms);
    assert.equal(result.body.booking.totalPrice, 8);
  });
  it('serializes two counters and accepts only the latest explicit source offer', async () => {
    const source = await request();
    const offers = await Promise.all([counter(source.id, { totalPrice: 8 }), counter(source.id, { totalPrice: 9 })]);
    assert(offers.every(result => result.status === 201));
    const pending = data.conversations[0].messages.find(message => message.type === 'offer' && message.status === 'pending');
    const replaced = data.conversations[0].messages.find(message => message.type === 'offer' && message.status === 'countered');
    assert(pending); assert(replaced);
    const results = await Promise.all([accept(pending), accept(replaced)]);
    assert.equal(results[0].status, 201); assert.equal(results[1].status, 409);
    assert.equal(data.rentals.length, 1); assert.equal(data.rentals[0].id, source.id);
    assert.equal(data.rentals[0].totalPrice, pending.totalPrice);
  });
  it('uses one explicit comparison day at western and eastern time zone boundaries', () => {
    const row = { status: 'active', endDate: '2026-12-29' };
    assert.equal(ownerRentalDisplayStatus(row, '2026-12-29'), 'active');
    assert.equal(ownerRentalDisplayStatus(row, '2026-12-30'), 'overdue');
    assert.equal(ownerRentalDisplayStatus({ ...row, status: 'extension_requested' }, '2026-12-30'), 'overdue');
    assert.equal(ownerRentalDisplayStatus({ ...row, status: 'completed' }, '2026-12-30'), 'completed');
  });
  it('keeps a declined counter bound when the next offer explicitly continues that request', async () => {
    const source = await request(), first = await counter(source.id);
    assert.equal((await api(borrower, 'POST', `/conversations/1/offers/${first.body.id}/decline`)).status, 200);
    const next = await api(borrower, 'POST', '/conversations/1/offers', { ...dates, totalPrice: 9, sourceRequestId: source.id });
    assert.equal(next.status, 201);
    const result = await api(owner, 'POST', `/conversations/1/offers/${next.body.id}/accept`);
    assert.equal(result.status, 201); assert.equal(result.body.booking.id, source.id);
    assert.equal(data.rentals.length, 1); assert.equal(data.rentals[0].totalPrice, 9);
    assert.deepEqual((await api(owner, 'GET', '/bookings/requests')).body, []);
  });
  for (const status of ['confirmed', 'completed']) {
    it(`allows an independent offer after a source negotiation is ${status}`, async () => {
      const source = await request(), first = await counter(source.id);
      await accept(first.body);
      data.rentals[0].status = status;
      const next = await counter(undefined, { startDate: '2099-07-01', endDate: '2099-07-03' });
      const result = await accept(next.body);
      assert.equal(result.status, 201); assert.notEqual(result.body.booking.id, source.id);
      assert.equal(data.rentals.length, 2); assert.equal(data.rentals[0].status, status);
      assert.equal(next.body.sourceRequestId, undefined);
    });
  }
  it('keeps independent offers independent even when dates match a pending request', async () => {
    const source = await request(), offer = await counter(undefined), result = await accept(offer.body);
    assert.equal(result.status, 201); assert.notEqual(result.body.booking.id, source.id);
    assert.equal(data.rentals.find(row => row.id === source.id).status, 'requested');
  });
  for (const status of ['declined', 'confirmed', 'cancelled']) {
    it(`refuses a source ${status} before sending or accepting without answering its offer`, async () => {
      const source = await request(), offer = await counter(source.id);
      data.rentals[0].status = status;
      const snapshot = structuredClone(data);
      assert.equal((await counter(source.id)).status, 409);
      assert.equal((await accept(offer.body)).status, 409);
      assert.deepEqual(data, snapshot);
    });
  }
  it('rejects malformed, missing, wrong listing and unrelated participant source IDs', async () => {
    const source = await request();
    for (const id of [null, '1', 0, -1, 1.5, 999]) assert.equal((await counter(id)).status, 400);
    for (const changes of [{ listingId: 99 }, { ownerId: 'unrelated' }, { borrowerId: 'unrelated' }]) {
      Object.assign(data.rentals[0], source, changes);
      assert.equal((await counter(source.id)).status, 400);
    }
    assert.equal(data.conversations[0].messages.filter(message => message.type === 'offer').length, 0);
  });
  it('revalidates participant and listing relationships at acceptance', async () => {
    const source = await request(), offer = await counter(source.id);
    data.rentals[0].borrowerId = 'another-user';
    assert.equal((await accept(offer.body)).status, 400);
    assert.equal(data.rentals[0].status, 'requested');
    assert.equal(data.conversations[0].messages.at(-1).status, 'pending');
  });
  it('serializes counter acceptance against declining the source', async () => {
    const source = await request(), offer = await counter(source.id);
    const results = await Promise.all([accept(offer.body), api(owner, 'PATCH', `/bookings/${source.id}/status`, { status: 'declined' })]);
    assert.equal(results.filter(result => result.status < 300).length, 1);
    assert.equal(results.filter(result => result.status === 409).length, 1);
    assert.equal(data.rentals.length, 1);
    assert.equal(data.conversations[0].messages.at(-1).status, data.rentals[0].status === 'confirmed' ? 'accepted' : 'pending');
  });
  it('returns once during a pending extension, preserves history and refuses late answers', async () => {
    const source = await request();
    await api(owner, 'PATCH', `/bookings/${source.id}/status`, { status: 'confirmed' });
    await api(borrower, 'POST', `/handoff/${source.id}/pickup`, { condition: 'Minor wear', notes: 'Small scratch', accessoriesComplete: true });
    const pickup = structuredClone(data.rentals[0].pickupCheck);
    await api(borrower, 'POST', `/bookings/${source.id}/extensions`, { newEndDate: '2099-06-05' });
    const results = await Promise.all([1, 2].map(() => api(owner, 'POST', `/handoff/${source.id}/return`, { condition: 'As described' })));
    assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
    const row = data.rentals[0];
    assert.equal(row.status, 'completed'); assert.equal(row.totalPrice, source.totalPrice); assert.equal(row.endDate, source.endDate);
    assert.deepEqual(row.pickupCheck, pickup);
    assert.equal(row.extensionRequest.status, 'cancelled'); assert.equal(row.extensionRequest.newEndDate, '2099-06-05');
    assert.ok(Date.parse(row.extensionRequest.resolvedAt));
    const snapshot = structuredClone(row);
    for (const approve of [true, false]) assert.equal((await api(owner, 'PATCH', `/bookings/${source.id}/extensions`, { approve })).status, 409);
    assert.deepEqual(row, snapshot);
  });
  it('filters overdue active rentals and pending extensions without storing overdue', async () => {
    const base = { listingId: 1, ownerId: owner, borrowerId: borrower, ...dates, totalPrice: 10 };
    data.rentals.push(
      { ...base, id: 1, endDate: '2020-01-03', status: 'active' },
      { ...base, id: 2, endDate: '2020-01-03', status: 'extension_requested' },
      { ...base, id: 3, endDate: '2020-01-03', status: 'completed' }, { ...base, id: 4, status: 'active' },
    );
    const before = structuredClone(data.rentals), result = await api(owner, 'GET', '/owner/dashboard?status=overdue');
    assert.equal(result.status, 200); assert.deepEqual(result.body.rentals.map(row => row.id), [1, 2]);
    assert.deepEqual(result.body.rentals.map(row => row.status), ['active', 'extension_requested']);
    assert.deepEqual(data.rentals, before);
  });
});
