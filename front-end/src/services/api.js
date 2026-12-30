// Shared helper for calling the Express back-end.
// Vite proxies /api during development; Express serves it in production.

const NOT_RUNNING = 'Could not connect to DormShare. Please try again.'

let activeSessionToken = null
let sessionRevision = 0
const invalidationListeners = new Set()

export function subscribeSessionInvalidation(listener) {
  invalidationListeners.add(listener)
  return () => invalidationListeners.delete(listener)
}

export function setSessionToken(token) {
  activeSessionToken = token || null
  sessionRevision += 1
}

export class ApiError extends Error {
  constructor(message, status, errors, retryAfterSeconds) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.errors = errors
    if (retryAfterSeconds) this.retryAfterSeconds = retryAfterSeconds
  }
}

// Explicit token overrides the active session.
// Public authentication routes never inherit an existing session.
export async function api(path, { method = 'GET', body, token, signal } = {}) {
  signal?.throwIfAborted()
  const inheritsSession = token === undefined && !path.startsWith('/auth/')
  const requestToken = token === undefined
    ? (inheritsSession ? activeSessionToken : null)
    : token
  const requestRevision = sessionRevision

  const ensureCurrentSession = () => {
    signal?.throwIfAborted()
    if (inheritsSession && requestRevision !== sessionRevision) {
      throw new ApiError('Session changed. Please try again.', 401)
    }
  }

  const isUpload = typeof FormData !== 'undefined' && body instanceof FormData

  const options = {
    method,
    // Photo uploads can be several MB on a slow mobile connection.
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(isUpload ? 60000 : 15000)])
      : AbortSignal.timeout(isUpload ? 60000 : 15000),
  }

  const headers = {}

  if (isUpload) {
    // No Content-Type here: the browser adds multipart/form-data with its boundary.
    options.body = body
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify(body)
  }

  if (requestToken) {
    headers.Authorization = `Bearer ${requestToken}`
  }

  if (Object.keys(headers).length) {
    options.headers = headers
  }

  let response

  try {
    response = await fetch(`/api${path}`, options)
  } catch {
    signal?.throwIfAborted()
    throw new ApiError(NOT_RUNNING, 0)
  }

  signal?.throwIfAborted()

  if (!response.ok) {
    const data = await response.json().catch(() => null)
    ensureCurrentSession()

    if (
      response.status === 401 &&
      !path.startsWith('/auth/') &&
      requestToken &&
      requestToken === activeSessionToken &&
      requestRevision === sessionRevision
    ) {
      for (const listener of invalidationListeners) listener()
    }

    const fallback = response.status === 502
      ? NOT_RUNNING
      : `Request failed (${response.status}).`

    const retryAfter = Number(response.headers?.get?.('Retry-After'))
    throw new ApiError(
      data?.error ?? fallback,
      response.status,
      data?.errors,
      Number.isSafeInteger(retryAfter) && retryAfter > 0 && retryAfter <= 3600 ? retryAfter : undefined,
    )
  }

  if (response.status === 204) {
    ensureCurrentSession()
    return null
  }

  let data

  try {
    data = await response.json()
  } catch {
    ensureCurrentSession()
    throw new ApiError(
      'DormShare returned an unreadable response. Please try again.',
      response.status,
    )
  }

  ensureCurrentSession()
  return data
}
