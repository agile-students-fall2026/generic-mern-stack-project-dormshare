import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers'
import { createAuthSession } from '../src/context/authSession.js'
import { api, setSessionToken } from '../src/services/api.js'
import { CURRENT_USER_ID, setCurrentUserId } from '../src/services/mockDataService.js'

const TOKEN_KEY = 'dormshare-session-token'
const pendingKey = 'dormshare-pending-verification'
const student = { id: 'account-session', email: 'session@nyu.edu', emailVerified: true }
const nextStudent = { ...student, id: 'account-next', email: 'next@nyu.edu' }
const tick = () => new Promise(setImmediate)

function setup(t, storedToken = null) {
  const previous = globalThis.sessionStorage
  const previousLocal = globalThis.localStorage
  const values = new Map(storedToken ? [[TOKEN_KEY, storedToken]] : [])
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  }
  globalThis.sessionStorage = storage
  globalThis.localStorage = storage // the sign-in token now lives in localStorage (#307)
  setSessionToken(null)
  setCurrentUserId(null)
  let user = null
  let pending = null
  let restoration = { status: 'restoring', error: null }
  const actions = createAuthSession({
    onCurrentUser: (value) => { user = value },
    onPendingSignup: (value) => { pending = value },
    onRestoration: (value) => { restoration = value },
  })
  t.after(() => {
    setSessionToken(null)
    setCurrentUserId(null)
    if (previous === undefined) delete globalThis.sessionStorage
    else globalThis.sessionStorage = previous
    if (previousLocal === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previousLocal
  })
  return { actions, storage, get user() { return user }, get pending() { return pending }, get state() { return restoration } }
}

test('a stored bearer remains untrusted until its server profile is validated', async (t) => {
  const session = setup(t, 'stored-token')
  const profile = Promise.withResolvers()
  const requests = []
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    requests.push({ path, token: options.headers?.Authorization })
    return path === '/api/users/me' ? profile.promise : Response.json([])
  })
  const restore = session.actions.retryRestoration()
  assert.equal(session.state.status, 'restoring')
  assert.equal(session.user, null)
  assert.equal(CURRENT_USER_ID, null)
  await api('/listings')
  assert.equal(requests[1].token, undefined)
  profile.resolve(Response.json({ user: student }))
  await restore
  assert.deepEqual(session.user, student)
  assert.equal(CURRENT_USER_ID, student.id)
  assert.equal(session.state.status, 'ready')
  await api('/listings/mine')
  assert.equal(requests.at(-1).token, 'Bearer stored-token')
})

test('only a validated login token is stored and logout removes it', async (t) => {
  const session = setup(t)
  const profile = Promise.withResolvers()
  const requested = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', async (path) => {
    if (path === '/api/auth/login') return Response.json({ token: 'new-token', user: nextStudent })
    requested.resolve()
    return profile.promise
  })
  const login = session.actions.signIn(student.email, 'synthetic-password')
  await requested.promise
  assert.equal(session.storage.getItem(TOKEN_KEY), null)
  assert.equal(session.user, null)
  profile.resolve(Response.json({ user: student }))
  await login
  assert.equal(session.storage.getItem(TOKEN_KEY), 'new-token')
  assert.deepEqual(session.user, student)
  session.actions.signOut()
  assert.equal(session.storage.getItem(TOKEN_KEY), null)
  assert.equal(CURRENT_USER_ID, null)
})

test('restoration without a stored token is anonymous and makes no request', async (t) => {
  const session = setup(t)
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected fetch') })
  await session.actions.retryRestoration()
  assert.equal(session.state.status, 'ready')
  assert.equal(session.user, null)
  assert.equal(fetch.mock.callCount(), 0)
})

test('invalid, expired or revoked stored bearer rejection clears the local session', async (t) => {
  const session = setup(t, 'rejected-token')
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Please sign in.' }, { status: 401 }))
  await session.actions.retryRestoration()
  assert.equal(session.storage.getItem(TOKEN_KEY), null)
  assert.equal(session.user, null)
  assert.equal(CURRENT_USER_ID, null)
  assert.equal(session.state.status, 'ready')
})

for (const failure of ['network', 'server', 'unreadable']) {
  test(`${failure} restoration failure retains the token and supports retry`, async (t) => {
    const session = setup(t, 'retry-token')
    let available = false
    t.mock.method(globalThis, 'fetch', async () => {
      if (available) return Response.json({ user: student })
      if (failure === 'network') throw new TypeError('offline')
      return failure === 'server'
        ? Response.json({ error: 'Temporarily unavailable.' }, { status: 503 })
        : new Response('broken JSON', { status: 200 })
    })
    await session.actions.retryRestoration()
    assert.equal(session.storage.getItem(TOKEN_KEY), 'retry-token')
    assert.equal(session.user, null)
    assert.equal(session.state.status, 'error')
    assert.ok(session.state.error)
    available = true
    await session.actions.retryRestoration()
    assert.deepEqual(session.user, student)
    assert.equal(session.state.status, 'ready')
    assert.equal(session.state.error, null)
  })
}

for (const action of ['logout', 'reset']) {
  test(`${action} defeats a late restoration and removes an uninstalled stored token`, async (t) => {
    const session = setup(t, 'old-token')
    const profile = Promise.withResolvers()
    t.mock.method(globalThis, 'fetch', async () => profile.promise)
    const restore = session.actions.retryRestoration()
    if (action === 'logout') session.actions.signOut()
    else session.actions.prepareResetSignOut(student.email)()
    assert.equal(session.storage.getItem(TOKEN_KEY), null)
    profile.resolve(Response.json({ user: student }))
    await restore
    assert.equal(session.user, null)
    assert.equal(session.state.status, 'ready')
  })
}

for (const status of [200, 401]) {
  test(`a late restoration (${status}) cannot replace or erase a newer login`, async (t) => {
    const session = setup(t, 'old-token')
    const oldProfile = Promise.withResolvers()
    t.mock.method(globalThis, 'fetch', async (path, options) => {
      if (path === '/api/auth/login') return Response.json({ token: 'new-token' })
      return options.headers.Authorization === 'Bearer old-token'
        ? oldProfile.promise : Response.json({ user: nextStudent })
    })
    const restore = session.actions.retryRestoration()
    await session.actions.signIn(nextStudent.email, 'synthetic-password')
    oldProfile.resolve(Response.json(status === 200 ? { user: student } : { error: 'Old token.' }, { status }))
    await restore
    assert.deepEqual(session.user, nextStudent)
    assert.equal(session.storage.getItem(TOKEN_KEY), 'new-token')
    assert.equal(session.state.status, 'ready')
  })
}

for (const finishBeforeReset of [false, true]) {
  test(`reset clears an old token retried after reset started (restore finished=${finishBeforeReset})`, async (t) => {
    const session = setup(t, 'old-token')
    let failing = true
    const profile = Promise.withResolvers()
    t.mock.method(globalThis, 'fetch', async () => failing
      ? Response.json({ error: 'Unavailable.' }, { status: 503 }) : profile.promise)
    await session.actions.retryRestoration()
    const finishReset = session.actions.prepareResetSignOut(student.email)
    failing = false
    const retry = session.actions.retryRestoration()
    if (finishBeforeReset) {
      profile.resolve(Response.json({ user: student }))
      await retry
    }
    finishReset()
    if (!finishBeforeReset) {
      profile.resolve(Response.json({ user: student }))
      await retry
    }
    assert.equal(session.user, null)
    assert.equal(session.storage.getItem(TOKEN_KEY), null)
    assert.equal(session.state.status, 'ready')
  })
}

test('connect cleanup fences abandoned restoration and reconnect works in StrictMode', async (t) => {
  const session = setup(t, 'stored-token')
  const first = Promise.withResolvers()
  const second = Promise.withResolvers()
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => (++requests === 1 ? first.promise : second.promise))
  const disconnect = session.actions.connect()
  disconnect()
  const disconnectAgain = session.actions.connect()
  t.after(disconnectAgain)
  first.resolve(Response.json({ user: nextStudent }))
  await tick()
  assert.equal(session.user, null)
  second.resolve(Response.json({ user: student }))
  await tick()
  assert.deepEqual(session.user, student)
  assert.equal(session.state.status, 'ready')
})

test('active session rejection clears token and identity but preserves pending verification', async (t) => {
  const session = setup(t)
  const pending = { email: 'pending@nyu.edu' }
  t.after(session.actions.connect())
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path === '/api/auth/login') return Response.json({ token: 'active-token' })
    if (path === '/api/auth/signup') return Response.json({ user: { email: pending.email } })
    if (path === '/api/users/me' && options.method === 'GET') return Response.json({ user: student })
    return Response.json({ error: 'Session expired.' }, { status: 401 })
  })
  await session.actions.signIn(student.email, 'synthetic-password')
  await session.actions.signUp('Pending student', pending.email, 'synthetic-password')
  await assert.rejects(session.actions.updateProfile('Student', 'Library'), { status: 401 })
  assert.equal(session.user, null)
  assert.equal(CURRENT_USER_ID, null)
  assert.equal(session.storage.getItem(TOKEN_KEY), null)
  assert.deepEqual(session.pending, pending)
  assert.deepEqual(JSON.parse(session.storage.getItem(pendingKey)), pending)
})

test('unavailable storage still allows in-memory sign-in and sign-out', async (t) => {
  const session = setup(t)
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { throw new Error('Storage blocked') } })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Storage blocked') } })
  t.after(() => {
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, writable: true, value: undefined })
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: undefined })
  })
  t.mock.method(globalThis, 'fetch', async (path) => Response.json(path === '/api/auth/login' ? { token: 'memory-token' } : { user: student }))
  await session.actions.retryRestoration()
  await session.actions.signIn(student.email, 'synthetic-password')
  assert.deepEqual(session.user, student)
  session.actions.signOut()
  assert.equal(session.user, null)
})

test('a temporary failure can retry an in-memory token when storage is blocked', async (t) => {
  const session = setup(t)
  for (const method of ['getItem', 'setItem', 'removeItem']) {
    t.mock.method(session.storage, method, () => { throw new Error('Storage blocked') })
  }
  let failing = false
  t.mock.method(globalThis, 'fetch', async (path) => {
    if (path === '/api/auth/login') return Response.json({ token: 'memory-token' })
    return failing ? Response.json({ error: 'Unavailable' }, { status: 503 }) : Response.json({ user: student })
  })
  await session.actions.signIn(student.email, 'synthetic-password')
  failing = true
  await session.actions.retryRestoration()
  assert.equal(session.state.status, 'error')
  assert.equal(session.user, null)
  failing = false
  await session.actions.retryRestoration()
  assert.deepEqual(session.user, student)
})

test('the sign-in token survives closing the browser and is cleared on sign out (#307)', async (t) => {
  const first = setup(t)
  t.mock.method(globalThis, 'fetch', async (path) => Response.json(path === '/api/auth/login' ? { token: 'three-day-token' } : { user: student }))
  await first.actions.signIn(student.email, 'synthetic-password')
  assert.equal(first.storage.getItem(TOKEN_KEY), 'three-day-token')

  // Closing the browser clears per-tab sessionStorage but keeps localStorage.
  const kept = new Map([[TOKEN_KEY, first.storage.getItem(TOKEN_KEY)]])
  const reopened = setup(t, kept.get(TOKEN_KEY))
  await reopened.actions.retryRestoration()
  assert.deepEqual(reopened.user, student)
  assert.equal(reopened.state.status, 'ready')

  reopened.actions.signOut()
  assert.equal(reopened.storage.getItem(TOKEN_KEY), null)
})

// Two tabs share localStorage but each has its own session object (#307).
function twoTabs(t, tokenA) {
  const a = setup(t, tokenA)
  const b = setup(t)
  globalThis.localStorage = a.storage
  globalThis.sessionStorage = a.storage
  return { a, b, storage: a.storage }
}
const bearer = (options) => options.headers?.Authorization

test('an older tab cannot overwrite a newer session when its restoration succeeds late (#307)', async (t) => {
  const { a, b, storage } = twoTabs(t, 'token-a')
  const profileA = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path === '/api/auth/login') return Response.json({ token: 'token-b' })
    if (path === '/api/users/me') return bearer(options) === 'Bearer token-a' ? profileA.promise : Response.json({ user: nextStudent })
    return Response.json([])
  })
  const restoring = a.actions.retryRestoration()
  await b.actions.signIn(nextStudent.email, 'synthetic-password')
  assert.equal(storage.getItem(TOKEN_KEY), 'token-b')

  profileA.resolve(Response.json({ user: student }))
  await restoring
  await tick()
  await tick()
  assert.equal(storage.getItem(TOKEN_KEY), 'token-b')
  assert.deepEqual(a.user, nextStudent, 'the old tab follows the newer session')
})

test('an older tab cannot delete a newer session when its restoration is rejected late (#307)', async (t) => {
  const { a, b, storage } = twoTabs(t, 'token-a')
  const profileA = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path === '/api/auth/login') return Response.json({ token: 'token-b' })
    if (path === '/api/users/me') return bearer(options) === 'Bearer token-a' ? profileA.promise : Response.json({ user: nextStudent })
    return Response.json([])
  })
  const restoring = a.actions.retryRestoration()
  await b.actions.signIn(nextStudent.email, 'synthetic-password')

  profileA.resolve(Response.json({ error: 'Invalid or expired session.' }, { status: 401 }))
  await restoring
  await tick()
  await tick()
  assert.equal(storage.getItem(TOKEN_KEY), 'token-b')
  assert.deepEqual(a.user, nextStudent)
})

test('a tab follows another tab that signs out or signs in (#307)', async (t) => {
  const { a, storage } = twoTabs(t, 'token-a')
  t.mock.method(globalThis, 'fetch', async (path, options) =>
    path === '/api/users/me'
      ? Response.json({ user: bearer(options) === 'Bearer token-b' ? nextStudent : student })
      : Response.json([]))
  await a.actions.retryRestoration()
  assert.deepEqual(a.user, student)

  storage.removeItem(TOKEN_KEY) // another tab signed out
  a.actions.syncFromStorage()
  assert.equal(a.user, null)
  assert.equal(a.state.status, 'ready')

  storage.setItem(TOKEN_KEY, 'token-b') // another tab signed in
  a.actions.syncFromStorage()
  await tick()
  await tick()
  assert.deepEqual(a.user, nextStudent)
})

test('signing out in an older tab leaves a newer tab\'s session stored (#307)', async (t) => {
  const { a, b, storage } = twoTabs(t, 'token-a')
  t.mock.method(globalThis, 'fetch', async (path) =>
    path === '/api/auth/login' ? Response.json({ token: 'token-b' }) : Response.json({ user: path === '/api/users/me' ? nextStudent : [] }))
  await a.actions.retryRestoration()
  await b.actions.signIn(nextStudent.email, 'synthetic-password')
  a.actions.signOut()
  assert.equal(storage.getItem(TOKEN_KEY), 'token-b')
})

test('a sign-in started before another tab\'s session was adopted cannot replace it (#307)', async (t) => {
  const { a, b, storage } = twoTabs(t)
  const slowLogin = Promise.withResolvers()
  let logins = 0
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path === '/api/auth/login') return (logins += 1) === 1 ? slowLogin.promise : Response.json({ token: 'token-b' })
    if (path === '/api/users/me') return Response.json({ user: bearer(options) === 'Bearer token-b' ? nextStudent : student })
    return Response.json([])
  })
  const olderSignIn = a.actions.signIn(student.email, 'synthetic-password')
  await tick()
  await b.actions.signIn(nextStudent.email, 'synthetic-password')
  a.actions.syncFromStorage() // what the storage event does in tab A
  await tick()
  await tick()
  assert.deepEqual(a.user, nextStudent)

  slowLogin.resolve(Response.json({ token: 'token-a' }))
  await assert.rejects(olderSignIn, /Session changed/)
  assert.equal(storage.getItem(TOKEN_KEY), 'token-b')
  assert.deepEqual(a.user, nextStudent)
})

test('a password-reset cleanup captured before another tab\'s session was adopted cannot clear it (#307)', async (t) => {
  const { a, b, storage } = twoTabs(t, 'token-a')
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path === '/api/auth/login') return Response.json({ token: 'token-b' })
    if (path === '/api/users/me') return Response.json({ user: bearer(options) === 'Bearer token-b' ? nextStudent : student })
    return Response.json([])
  })
  await a.actions.retryRestoration()
  const olderResetCleanup = a.actions.prepareResetSignOut(student.email)
  await b.actions.signIn(nextStudent.email, 'synthetic-password')
  a.actions.syncFromStorage()
  await tick()
  await tick()
  assert.deepEqual(a.user, nextStudent)

  olderResetCleanup()
  assert.equal(storage.getItem(TOKEN_KEY), 'token-b')
  assert.deepEqual(a.user, nextStudent)
})
