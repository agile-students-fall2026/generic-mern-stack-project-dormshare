import assert from 'node:assert/strict'
import { test } from 'node:test'
import { api, ApiError, setSessionToken } from '../src/services/api.js'
import * as sessionApi from '../src/services/api.js'

test('GET returns the parsed JSON from an /api path', async (t) => {
  const fetchMock = t.mock.method(
    globalThis,
    'fetch',
    async () => Response.json([{ id: 1 }])
  )

  assert.deepEqual(await api('/listings/mine'), [{ id: 1 }])

  const [url, options] = fetchMock.mock.calls[0].arguments
  assert.equal(url, '/api/listings/mine')
  assert.equal(options.method, 'GET')
  assert.equal(options.body, undefined)
})

test('an already cancelled request never starts a network call', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json([]))
  const request = new AbortController()
  request.abort()

  await assert.rejects(api('/listings', { signal: request.signal }), { name: 'AbortError' })
  assert.equal(fetchMock.mock.callCount(), 0)
})

test('caller cancellation while reading a response preserves the abort reason', async (t) => {
  const request = new AbortController()
  const reading = Promise.withResolvers()
  const body = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    status: 200,
    json() { reading.resolve(); return body.promise },
  }))

  const result = api('/listings', { signal: request.signal })
  await reading.promise
  request.abort()
  body.reject(request.signal.reason)

  await assert.rejects(result, { name: 'AbortError' })
})

test('caller cancellation support keeps the request timeout and network error message', async (t) => {
  const deadline = new AbortController()
  const timeout = t.mock.method(AbortSignal, 'timeout', () => deadline.signal)
  let networkSignal
  t.mock.method(globalThis, 'fetch', (_path, { signal }) => {
    networkSignal = signal
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
  })

  const request = new AbortController()
  const result = api('/listings', { signal: request.signal })
  deadline.abort(new DOMException('The operation timed out.', 'TimeoutError'))

  assert.equal(networkSignal.aborted, true)
  assert.equal(request.signal.aborted, false)
  assert.equal(timeout.mock.calls[0].arguments[0], 15000)
  await assert.rejects(result, { name: 'ApiError', status: 0, message: /Could not connect to DormShare/ })
})

test('POST sends the body as JSON', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ id: 9 }, { status: 201 }))

  assert.deepEqual(
    await api('/listings', {
      method: 'POST',
      body: { title: 'Kettle' },
    }),
    { id: 9 }
  )

  const [, options] = fetchMock.mock.calls[0].arguments
  assert.equal(options.method, 'POST')
  assert.equal(options.headers['Content-Type'], 'application/json')
  assert.equal(options.body, '{"title":"Kettle"}')
})

test('an empty 204 response returns null', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(null, { status: 204 })
  )

  assert.equal(
    await api('/notifications/1', { method: 'DELETE' }),
    null
  )
})

test('a successful response with malformed JSON throws', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    new Response('{"id": 1', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))

  await assert.rejects(api('/listings/mine'), (error) => {
    assert.ok(error instanceof ApiError)
    assert.equal(
      error.message,
      'DormShare returned an unreadable response. Please try again.'
    )
    assert.equal(error.status, 200)
    return true
  })
})

test('a successful response whose body fails to read throws', async (t) => {
  const body = new ReadableStream({
    start(controller) {
      controller.error(
        new DOMException('The operation timed out.', 'TimeoutError')
      )
    },
  })

  t.mock.method(globalThis, 'fetch', async () =>
    new Response(body, { status: 200 }))

  await assert.rejects(api('/mock-data'), {
    name: 'ApiError',
    message: 'DormShare returned an unreadable response. Please try again.',
    status: 200,
  })
})

test('a route error keeps the server message, status, and field errors', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json(
      {
        error: 'Invalid listing details.',
        errors: { title: 'Add a title.' },
      },
      { status: 400 }
    ))

  await assert.rejects(
    api('/listings', { method: 'POST', body: {} }),
    (error) => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.message, 'Invalid listing details.')
      assert.equal(error.status, 400)
      assert.deepEqual(error.errors, { title: 'Add a title.' })
      return true
    }
  )
})

test('a non-JSON error reports its status', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('Too many', { status: 429 })
  )

  await assert.rejects(api('/mock-data'), {
    message: 'Request failed (429).',
    status: 429,
  })
})

test('says the back-end is not running when the proxy or network fails', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('', { status: 502 })
  )

  await assert.rejects(api('/mock-data'), {
    message: /Could not connect to DormShare/,
    status: 502,
  })

  t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('fetch failed')
  })

  await assert.rejects(api('/mock-data'), {
    message: /Could not connect to DormShare/,
    status: 0,
  })
})

test('sends a bearer token with authenticated requests', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ user: { id: 'account-1' } }))

  await api('/users/me', {
    method: 'PUT',
    body: {
      displayName: 'Test Student',
      campusArea: 'Washington Square',
    },
    token: 'session-token',
  })

  const [url, options] = fetchMock.mock.calls[0].arguments
  assert.equal(url, '/api/users/me')
  assert.equal(options.headers.Authorization, 'Bearer session-token')
  assert.equal(options.headers['Content-Type'], 'application/json')
  assert.equal(
    options.body,
    JSON.stringify({
      displayName: 'Test Student',
      campusArea: 'Washington Square',
    })
  )
})

test('automatically sends the active token to existing services', async (t) => {
  setSessionToken('active-token')
  t.after(() => setSessionToken(null))

  const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json([]))

  await api('/listings/mine')
  await api('/owner/dashboard')
  await api('/bookings/requests')

  for (const call of fetchMock.mock.calls) {
    assert.equal(
      call.arguments[1].headers.Authorization,
      'Bearer active-token'
    )
  }
})

test('public authentication requests do not inherit the active token', async (t) => {
  setSessionToken('active-token')
  t.after(() => setSessionToken(null))

  const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ ok: true }))

  await api('/auth/login', {
    method: 'POST',
    body: {
      email: 'student@nyu.edu',
      password: 'password123',
    },
  })

  const [, options] = fetchMock.mock.calls[0].arguments
  assert.equal(options.headers.Authorization, undefined)
  assert.equal(options.headers['Content-Type'], 'application/json')
})

test('sign-out stops sending the previous token', async (t) => {
  setSessionToken('active-token')
  t.after(() => setSessionToken(null))

  const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json([]))

  await api('/listings/mine')

  setSessionToken(null)

  await api('/listings/mine')

  const first = fetchMock.mock.calls[0].arguments[1]
  const second = fetchMock.mock.calls[1].arguments[1]

  assert.equal(first.headers.Authorization, 'Bearer active-token')
  assert.equal(second.headers?.Authorization, undefined)
})

test('ignores a service response after the session changes', async (t) => {
  setSessionToken('previous-token')
  t.after(() => setSessionToken(null))

  let finishRequest

  t.mock.method(
    globalThis,
    'fetch',
    () => new Promise((resolve) => {
      finishRequest = resolve
    })
  )

  const request = api('/listings/mine')

  setSessionToken(null)

  finishRequest(Response.json([{ id: 1 }]))

  await assert.rejects(request, {
    name: 'ApiError',
    message: 'Session changed. Please try again.',
    status: 401,
  })
})

function watchInvalidation(t) {
  let count = 0
  const disconnect = sessionApi.subscribeSessionInvalidation(() => { count += 1 })
  t.after(disconnect)
  t.after(() => setSessionToken(null))
  return { get count() { return count }, disconnect }
}

for (const explicit of [false, true]) {
  test(`active bearer rejection notifies session listeners (explicit=${explicit})`, async (t) => {
    const events = watchInvalidation(t)
    setSessionToken('active-token')
    t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Sign in again.' }, { status: 401 }))
    await assert.rejects(api('/users/me', explicit ? { token: 'active-token' } : {}), { status: 401 })
    assert.equal(events.count, 1)
    events.disconnect()
    await assert.rejects(api('/users/me'), { status: 401 })
    assert.equal(events.count, 1)
  })
}

test('public auth failures and unrelated candidate tokens do not invalidate the active session', async (t) => {
  const events = watchInvalidation(t)
  setSessionToken('active-token')
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Rejected.' }, { status: 401 }))
  for (const path of ['/auth/login', '/auth/forgot-password', '/auth/verify-reset-code']) {
    await assert.rejects(api(path, { token: 'active-token' }), { status: 401 })
  }
  await assert.rejects(api('/users/me', { token: 'candidate-token' }), { status: 401 })
  await assert.rejects(api('/users/me', { token: null }), { status: 401 })
  setSessionToken(null)
  await assert.rejects(api('/users/me'), { status: 401 })
  assert.equal(events.count, 0)
})

test('forbidden and unavailable responses keep the active session', async (t) => {
  const events = watchInvalidation(t)
  setSessionToken('active-token')
  for (const status of [403, 503]) {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Rejected.' }, { status }))
    await assert.rejects(api('/listings/mine'), { status })
  }
  assert.equal(events.count, 0)
})

for (const explicit of [false, true]) {
  test(`an old 401 body cannot invalidate a newer session (explicit=${explicit})`, async (t) => {
    const events = watchInvalidation(t)
    setSessionToken('same-token')
    const body = Promise.withResolvers()
    const reading = Promise.withResolvers()
    t.mock.method(globalThis, 'fetch', async () => ({
      ok: false, status: 401,
      json() { reading.resolve(); return body.promise },
    }))
    const request = api('/users/me', explicit ? { token: 'same-token' } : {})
    await reading.promise
    setSessionToken(null)
    setSessionToken('same-token')
    body.resolve({ error: 'Old rejection.' })
    await assert.rejects(request, { status: 401 })
    assert.equal(events.count, 0)
  })
}
