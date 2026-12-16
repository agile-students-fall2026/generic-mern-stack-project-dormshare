import { api, setSessionToken, subscribeSessionInvalidation } from '../services/api.js'
import { setCurrentUserId } from '../services/mockDataService.js'

const PENDING_SIGNUP_KEY = 'dormshare-pending-verification'
const SESSION_TOKEN_KEY = 'dormshare-session-token'
const emailOf = (value) => typeof value === 'string' ? value.trim().toLowerCase() : ''
const validEmail = (email) => /^[^\s@]+@nyu\.edu$/.test(email)
const retryDelay = (value) => Number.isSafeInteger(value) && value > 0 && value <= 3600 ? value : 0

function publicPending(value) {
  const email = emailOf(value?.email)
  if (!validEmail(email) || value?.verified) return null
  return {
    email,
    ...(['sent', 'failed', 'requested'].includes(value.delivery) ? { delivery: value.delivery } : {}),
    ...(Number.isSafeInteger(value.resendAt) && value.resendAt > 0 && value.resendAt <= Date.now() + 3600000
      ? { resendAt: value.resendAt } : {}),
  }
}

// The sign-in token lives in localStorage so it survives reloads and closing the browser until
// the server-side token expires (three days, #307). The pending-signup record stays per tab.
function readStoredToken() {
  try {
    return globalThis.localStorage?.getItem(SESSION_TOKEN_KEY) || null
  } catch {
    return null
  }
}

// Storing a token always wins (a sign-in in this tab). Removing one only removes the token this
// tab knew about, so a slow response or sign-out in an old tab cannot delete a newer session that
// another tab stored meanwhile (#307).
function saveToken(token, removeOnly = null) {
  try {
    const storage = globalThis.localStorage
    if (token) storage?.setItem(SESSION_TOKEN_KEY, token)
    else if (removeOnly && storage?.getItem(SESSION_TOKEN_KEY) === removeOnly) storage.removeItem(SESSION_TOKEN_KEY)
  } catch {
    // Sign-in still works in memory when storage is unavailable.
  }
}

export function readPendingSignup() {
  try {
    const stored = JSON.parse(
      globalThis.sessionStorage?.getItem(PENDING_SIGNUP_KEY) ?? 'null'
    )

    const pending = publicPending(stored)
    // Rewrite old stored records using the public allowlist.
    savePendingSignup(pending)
    return pending
  } catch {
    // Verification still works in memory if storage is unavailable.
  }

  return null
}

function savePendingSignup(pending) {
  try {
    const value = publicPending(pending)
    if (value) {
      globalThis.sessionStorage?.setItem(
        PENDING_SIGNUP_KEY,
        JSON.stringify(value),
      )
    } else {
      globalThis.sessionStorage?.removeItem(PENDING_SIGNUP_KEY)
    }
  } catch {
    // Pending verification still works in memory.
  }
}

export function createAuthSession({
  onCurrentUser,
  onPendingSignup,
  onRestoration = () => {},
}) {
  let lastRequestId = 0
  let invalidatedThrough = 0
  let pendingSignupRequestId = 0
  let verificationRequestId = 0
  let pendingOperationId = 0
  let loginRequestId = 0
  let token = null
  let pendingSignup = readPendingSignup()
  let restorationRevision = 0
  let connectionRevision = 0
  let restorationToken = null
  // Counts changes of the shared session made by other tabs, so work started for an older session
  // (a pending sign-in or a password-reset cleanup) cannot replace or clear the newer one (#307).
  let sharedSessionRevision = 0

  function finishRestoration(status = 'ready', error = null) {
    onRestoration({ status, error })
  }

  function installSession(nextToken, user, signInRequestId = 0, persist = true) {
    token = nextToken
    restorationToken = null
    loginRequestId = signInRequestId
    setSessionToken(token)
    setCurrentUserId(user.id)
    // A restored token is already in storage. Rewriting it could replace a newer session.
    if (persist) saveToken(token)
    onCurrentUser(user)
    finishRestoration()
  }

  async function retryRestoration() {
    const requestId = ++lastRequestId
    const revision = ++restorationRevision
    const candidate = token || restorationToken || readStoredToken()
    restorationToken = candidate
    const current = () => revision === restorationRevision && requestId > invalidatedThrough
    clearSignedInSession(false)

    if (!candidate) {
      finishRestoration()
      return
    }

    finishRestoration('restoring')
    try {
      const { user } = await api('/users/me', { token: candidate })
      if (!current()) return
      // Another tab stored a different session while this one was restoring: follow it.
      const stored = readStoredToken()
      if (stored && stored !== candidate) {
        syncFromStorage()
        return
      }
      installSession(candidate, user, 0, false)
    } catch (error) {
      if (!current()) return
      if (error.status === 401) {
        clearSignedInSession()
        // Only this tab's own token was removed. Anything left is another tab's newer session.
        if (readStoredToken()) {
          syncFromStorage()
          return
        }
        finishRestoration()
      } else {
        finishRestoration('error', 'Could not restore your session. Please try again.')
      }
    }
  }

  // Another tab signed in, out, or replaced the stored session. Follow it and abandon any
  // restoration still running for the old token.
  function syncFromStorage() {
    const stored = readStoredToken()
    if (stored === (token || restorationToken)) return
    restorationRevision += 1
    sharedSessionRevision += 1
    invalidatedThrough = ++lastRequestId
    if (!stored) {
      clearSignedInSession(false)
      restorationToken = null
      finishRestoration()
      return
    }
    token = null
    restorationToken = null
    void retryRestoration()
  }

  function connect() {
    const revision = ++connectionRevision
    const unsubscribe = subscribeSessionInvalidation(() => {
      invalidatedThrough = ++lastRequestId
      clearSignedInSession()
      finishRestoration()
    })
    const onStorage = (event) => {
      if (event.key === null || event.key === SESSION_TOKEN_KEY) syncFromStorage()
    }
    globalThis.addEventListener?.('storage', onStorage)
    void retryRestoration()
    return () => {
      unsubscribe()
      globalThis.removeEventListener?.('storage', onStorage)
      if (revision === connectionRevision) restorationRevision += 1
    }
  }

  function updatePendingSignup(value, requestId = 0) {
    pendingSignup = value
    pendingSignupRequestId = requestId
    verificationRequestId = 0
    savePendingSignup(value)
    onPendingSignup(value)
  }

  async function signUp(fullName, email, password) {
    const requestId = ++lastRequestId
    pendingOperationId = requestId

    const result = await api('/auth/signup', {
      method: 'POST',
      body: { fullName, email, password },
    })

    if (requestId <= invalidatedThrough || requestId !== pendingOperationId) {
      throw new Error('Session changed. Please try again.')
    }

    updatePendingSignup({
      email: result.user.email,
      ...(['sent', 'failed'].includes(result.verification?.delivery)
        ? { delivery: result.verification.delivery } : {}),
      ...(retryDelay(result.verification?.retryAfterSeconds)
        ? { resendAt: Date.now() + retryDelay(result.verification.retryAfterSeconds) * 1000 } : {}),
    }, requestId)

    return result
  }

  async function verifyEmail(code) {
    const pending = pendingSignup

    if (!pending?.email || pending.verified) {
      throw new Error('Enter your NYU email to request a verification code.')
    }

    const requestId = ++lastRequestId
    verificationRequestId = requestId
    pendingOperationId = requestId

    const result = await api('/auth/verify', {
      method: 'POST',
      body: {
        email: pending.email,
        code,
      },
    })

    if (
      requestId <= invalidatedThrough ||
      requestId !== pendingOperationId ||
      pendingSignup !== pending
    ) {
      throw new Error('Session changed. Please try again.')
    }

    // Keep the email for sign-in while clearing pending verification storage.
    updatePendingSignup({
      email: pending.email,
      verified: true,
    }, requestId)

    return result.user
  }

  async function resendVerification(input) {
    const pending = pendingSignup
    const email = emailOf(input === undefined ? pending?.email : input)
    if (!validEmail(email)) throw new Error('Please enter a valid NYU email address.')
    if (input === undefined && pending?.verified) throw new Error('Your email is already verified. Sign in to continue.')
    const requestId = ++lastRequestId
    verificationRequestId = requestId
    pendingOperationId = requestId
    const current = () => requestId > invalidatedThrough && requestId === pendingOperationId && pendingSignup === pending
    try {
      const result = await api('/auth/resend-verification', { method: 'POST', body: { email } })
      if (!current()) throw new Error('Session changed. Please try again.')
      updatePendingSignup({ email, delivery: 'requested',
        resendAt: Date.now() + (retryDelay(result.retryAfterSeconds) || 60) * 1000 }, requestId)
      return result
    } catch (error) {
      if (!current()) throw new Error('Session changed. Please try again.', { cause: error })
      if (retryDelay(error.retryAfterSeconds)) {
        updatePendingSignup({ ...(pending?.email === email ? publicPending(pending) : {}), email,
          resendAt: Date.now() + error.retryAfterSeconds * 1000 }, requestId)
      }
      throw error
    }
  }

  async function startSession(path, body) {
    invalidatedThrough = lastRequestId
    const requestId = ++lastRequestId
    clearSignedInSession()
    finishRestoration()

    const session = await api(path, {
      method: 'POST',
      body,
    })

    const { user } = await api('/users/me', {
      token: session.token,
    })

    if (requestId <= invalidatedThrough) {
      throw new Error('Session changed. Please sign in again.')
    }

    installSession(session.token, user, requestId)
    updatePendingSignup(null)

    return user
  }

  const signIn = (email, password) => startSession('/auth/login', { email, password })
  const signInDemo = (userId) => startSession('/auth/demo-login', { userId })

  async function updateProfile(displayName, campusArea) {
    const requestToken = token

    if (!requestToken) {
      throw new Error('Please sign in again.')
    }

    const requestId = ++lastRequestId
    const { user } = await api('/users/me', {
      method: 'PUT',
      body: { displayName, campusArea },
      token: requestToken,
    })

    if (
      requestId <= invalidatedThrough ||
      token !== requestToken
    ) {
      throw new Error('Session changed. Please sign in again.')
    }

    onCurrentUser(user)
    return user
  }

  function clearSignedInSession(removeStoredToken = true) {
    const knownToken = token || restorationToken
    token = null
    loginRequestId = 0

    setSessionToken(null)
    setCurrentUserId(null)
    onCurrentUser(null)
    if (removeStoredToken) {
      restorationToken = null
      saveToken(null, knownToken)
    }
  }

  function signOut() {
    invalidatedThrough = ++lastRequestId
    clearSignedInSession()
    finishRestoration()
    updatePendingSignup(null)
  }

  function prepareResetSignOut(email) {
    const startedRequestId = lastRequestId
    const startedSharedRevision = sharedSessionRevision

    return () => {
      if (loginRequestId > startedRequestId || sharedSessionRevision !== startedSharedRevision) return

      restorationRevision += 1
      invalidatedThrough = Math.max(invalidatedThrough, startedRequestId)
      clearSignedInSession()
      finishRestoration()
      if (pendingSignupRequestId > startedRequestId || verificationRequestId > invalidatedThrough) return
      if (pendingSignup?.email === email && !pendingSignup.verified) return
      updatePendingSignup(null)
    }
  }

  return {
    connect,
    retryRestoration,
    syncFromStorage,
    signUp,
    verifyEmail,
    resendVerification,
    signIn,
    signInDemo,
    updateProfile,
    signOut,
    prepareResetSignOut,
  }
}
