import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAuthSession, readPendingSignup } from '../src/context/authSession.js'
import { api, setSessionToken } from '../src/services/api.js'

const key = 'dormshare-pending-verification'
const confirmation = 'If this email needs verification, a code will be sent.'
const deferred = () => {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

function setup(t, initial) {
  const previous = globalThis.sessionStorage
  const values = new Map(initial ? [[key, JSON.stringify(initial)]] : [])
  globalThis.sessionStorage = {
    getItem: (name) => values.get(name) ?? null,
    setItem: (name, value) => values.set(name, value),
    removeItem: (name) => values.delete(name),
  }
  setSessionToken(null)
  let pending = readPendingSignup()
  const actions = createAuthSession({ onCurrentUser() {}, onPendingSignup(value) { pending = value } })
  t.after(() => {
    setSessionToken(null)
    if (previous === undefined) delete globalThis.sessionStorage
    else globalThis.sessionStorage = previous
  })
  return { actions, values, get pending() { return pending } }
}

test('pending verification removes legacy codes and private fields from storage', (t) => {
  const session = setup(t, { email: 'student@nyu.edu', demoCode: '123456', code: '123456', secret: 'private' })
  assert.deepEqual(readPendingSignup(), { email: 'student@nyu.edu' })
  assert.deepEqual(JSON.parse(session.values.get(key)), { email: 'student@nyu.edu' })
})

test('signup keeps a failed delivery retryable without storing its returned secrets', async (t) => {
  const session = setup(t)
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    user: { email: 'student@nyu.edu' },
    verification: { delivery: 'failed', retryAfterSeconds: 60 },
    demoCode: '123456',
  }, { status: 201 }))
  const before = Date.now()
  await session.actions.signUp('Student', 'student@nyu.edu', 'password123')
  assert.equal(session.pending.email, 'student@nyu.edu')
  assert.equal(session.pending.delivery, 'failed')
  assert.ok(session.pending.resendAt >= before + 60000)
  assert.equal(JSON.stringify(session.pending).includes('123456'), false)
  assert.deepEqual(readPendingSignup(), session.pending)
})

test('real resend opens returning email verification and preserves only public status', async (t) => {
  const session = setup(t)
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(path, '/api/auth/resend-verification')
    assert.deepEqual(JSON.parse(options.body), { email: 'returning@nyu.edu' })
    return Response.json({ message: confirmation, retryAfterSeconds: 60 }, { status: 202 })
  })
  const result = await session.actions.resendVerification(' RETURNING@NYU.EDU ')
  assert.equal(result.message, confirmation)
  assert.equal(session.pending.email, 'returning@nyu.edu')
  assert.equal(session.pending.delivery, 'requested')
  assert.ok(session.pending.resendAt > Date.now())
  assert.deepEqual(readPendingSignup(), session.pending)
})

test('resend failures preserve the pending email and record Retry-After cooldown', async (t) => {
  const session = setup(t, { email: 'student@nyu.edu' })
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Too many attempts. Try again later.' }, {
    status: 429, headers: { 'Retry-After': '120' },
  }))
  const before = Date.now()
  await assert.rejects(session.actions.resendVerification(), { status: 429, retryAfterSeconds: 120 })
  assert.equal(session.pending.email, 'student@nyu.edu')
  assert.ok(session.pending.resendAt >= before + 120000)
})

test('a throttled different email keeps its cooldown without inheriting another email delivery result', async (t) => {
  const session = setup(t, { email: 'first@nyu.edu', delivery: 'failed', resendAt: Date.now() + 60000 })
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Too many attempts. Try again later.' }, {
    status: 429, headers: { 'Retry-After': '120' },
  }))
  await assert.rejects(session.actions.resendVerification('second@nyu.edu'), { status: 429 })
  assert.equal(session.pending.email, 'second@nyu.edu')
  assert.equal(Object.hasOwn(session.pending, 'delivery'), false)
  assert.ok(session.pending.resendAt > Date.now())
  assert.deepEqual(readPendingSignup(), session.pending)
})

test('a late resend cannot reopen verification after sign-out', async (t) => {
  const session = setup(t, { email: 'student@nyu.edu' })
  const response = deferred()
  t.mock.method(globalThis, 'fetch', () => response.promise)
  const resend = session.actions.resendVerification()
  session.actions.signOut()
  response.resolve(Response.json({ message: confirmation, retryAfterSeconds: 60 }, { status: 202 }))
  await assert.rejects(resend, /Session changed/)
  assert.equal(session.pending, null)
  assert.equal(readPendingSignup(), null)
})

test('verification success fences an earlier resend response', async (t) => {
  const session = setup(t, { email: 'student@nyu.edu' })
  const response = deferred()
  t.mock.method(globalThis, 'fetch', (path) => path.endsWith('resend-verification') ? response.promise : Response.json({
    user: { email: 'student@nyu.edu', emailVerified: true },
  }))
  const resend = session.actions.resendVerification()
  await session.actions.verifyEmail('123456')
  response.resolve(Response.json({ message: confirmation, retryAfterSeconds: 60 }, { status: 202 }))
  await assert.rejects(resend, /Session changed/)
  assert.equal(session.pending.verified, true)
  assert.equal(readPendingSignup(), null)
})

test('authentication API exposes only a bounded public retry delay', async (t) => {
  setup(t)
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Wait before retrying.' }, {
    status: 429, headers: { 'Retry-After': '45' },
  }))
  await assert.rejects(api('/auth/resend-verification', { method: 'POST', body: { email: 'student@nyu.edu' } }), {
    status: 429, retryAfterSeconds: 45,
  })
})


test('non-NYU email verification survives a reload and can request a new code', async (t) => {
  const session = setup(t, { email: 'member@example.com', delivery: 'failed' })
  assert.equal(readPendingSignup().email, 'member@example.com')
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(path, '/api/auth/resend-verification')
    assert.deepEqual(JSON.parse(options.body), { email: 'member@example.com' })
    return Response.json({ message: confirmation, retryAfterSeconds: 60 }, { status: 202 })
  })
  await session.actions.resendVerification()
  assert.equal(session.pending.delivery, 'requested')
  assert.equal(readPendingSignup().email, 'member@example.com')
})
