import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mockResponse } from './fixtures.js'

let moduleId = 0
const freshService = () => import(`../src/services/mockDataService.js?identity=${moduleId++}`)
const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const assertEmpty = (service) => {
  for (const read of ['getListings', 'getRentals', 'getConversations', 'getReviews', 'getItemRequests']) {
    assert.deepEqual(service[read](), [], read)
  }
  assert.equal(service.getUser('owner-1'), undefined)
}

test('starts anonymous and clears every bootstrap array on switching or signing out', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(mockResponse()))
  const service = await freshService()
  assert.equal(service.CURRENT_USER_ID, null)
  for (const id of ['owner-1', 'student-2', null]) {
    await service.loadMockData()
    assert.ok(service.getRentals().length > 0)
    service.setCurrentUserId(id)
    assert.equal(service.CURRENT_USER_ID, id)
    assertEmpty(service)
  }
})

test('reloads an anonymous bootstrap after sign-in and preserves same-identity local changes', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json(mockResponse()))
  const service = await freshService()
  await service.loadMockData()
  service.setCurrentUserId('owner-1')
  await service.loadMockData()
  service.updateListing(1, { title: 'Local change' })
  service.setCurrentUserId('owner-1')
  await service.loadMockData()
  assert.equal(fetchMock.mock.callCount(), 2)
  assert.equal(service.getListings()[0].title, 'Local change')
})

test('notifies identity subscribers once per change and supports unsubscribe', async () => {
  const service = await freshService()
  const revisions = []
  const unsubscribe = service.subscribeMockDataIdentity(() => revisions.push(service.getMockDataRevision()))
  const initial = service.getMockDataRevision()
  service.setCurrentUserId('owner-1')
  service.setCurrentUserId('owner-1')
  service.setCurrentUserId(null)
  unsubscribe()
  service.setCurrentUserId('student-2')
  assert.deepEqual(revisions, [initial + 1, initial + 2])
})

test('keeps deletion markers for the same identity and clears them with old owner data on switching', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(mockResponse()))
  const service = await freshService()
  service.setCurrentUserId('owner-1')
  await service.loadMockData()
  const old = service.getListings()[0]
  service.evictListing(old.id)
  service.setCurrentUserId('owner-1')
  assert.throws(() => service.cacheListing(old), /permanently deleted/)
  service.setCurrentUserId(null)
  assertEmpty(service)
  service.setCurrentUserId('student-2')
  assertEmpty(service)
  const current = { ...old, ownerId: 'student-2', title: 'New identity data' }
  assert.deepEqual(service.cacheListing(current), current)
  assert.deepEqual(service.getListings(), [current])
})

test('a superseded response cannot repopulate arrays after returning to the same identity', async (t) => {
  const pending = deferred()
  let calls = 0
  t.mock.method(globalThis, 'fetch', () => ++calls === 1 ? pending.promise : Promise.resolve(Response.json(mockResponse())))
  const service = await freshService()
  service.setCurrentUserId('owner-1')
  const old = service.loadMockData()
  const rejected = assert.rejects(old, /session changed/i)
  service.setCurrentUserId('student-2')
  service.setCurrentUserId('owner-1')
  await service.loadMockData()
  service.updateListing(1, { title: 'Current identity data' })
  pending.resolve(Response.json(mockResponse()))
  await rejected
  assert.equal(service.getListings()[0].title, 'Current identity data')
})

for (const outcome of ['success', 'error']) {
  test(`late ${outcome} cannot clear the new identity's pending load`, async (t) => {
    const previous = deferred()
    const current = deferred()
    let calls = 0
    t.mock.method(globalThis, 'fetch', () => ++calls === 1 ? previous.promise : current.promise)
    const service = await freshService()
    const old = service.loadMockData()
    const rejected = assert.rejects(old)
    service.setCurrentUserId('owner-1')
    const loading = service.loadMockData()
    if (outcome === 'success') previous.resolve(Response.json(mockResponse()))
    else previous.reject(new Error('Old network failure'))
    await rejected
    assertEmpty(service)
    assert.equal(service.loadMockData(), loading)
    assert.equal(calls, 2)
    current.resolve(Response.json(mockResponse()))
    await loading
    assert.ok(service.getListings().length > 0)
  })
}
