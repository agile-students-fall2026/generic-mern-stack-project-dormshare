import { api, setSessionToken, subscribeSessionInvalidation } from '../services/api.js'
import { setCurrentUserId } from '../services/mockDataService.js'

const PENDING_SIGNUP_KEY = 'dormshare-pending-verification'
const SESSION_TOKEN_KEY = 'dormshare-session-token'

function readStoredToken() {
  try {
    return globalThis.sessionStorage?.getItem(SESSION_TOKEN_KEY) || null
  } catch {
    return null
  }
}

function saveToken(token) {
  try {
    if (token) globalThis.sessionStorage?.setItem(SESSION_TOKEN_KEY, token)
    else globalThis.sessionStorage?.removeItem(SESSION_TOKEN_KEY)
  } catch {
    // Sign-in still works in memory when storage is unavailable.
  }
}

export function readPendingSignup() {
  try {
    const stored = JSON.parse(
      globalThis.sessionStorage?.getItem(PENDING_SIGNUP_KEY) ?? 'null'
    )

    if (
      typeof stored?.email === 'string' &&
      /^[^\s@]+@nyu\.edu$/.test(stored.email) &&
      typeof stored.demoCode === 'string' &&
      /^\d{6}$/.test(stored.demoCode)
    ) {
      return {
        email: stored.email,
        demoCode: stored.demoCode,
      }
    }
  } catch {
    // Verification still works in memory if storage is unavailable.
  }

  return null
}

function savePendingSignup(pending) {
  try {
    if (pending?.demoCode) {
      globalThis.sessionStorage?.setItem(
        PENDING_SIGNUP_KEY,
        JSON.stringify(pending),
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
  let loginRequestId = 0
  let token = null
  let pendingSignup = readPendingSignup()
  let restorationRevision = 0
  let connectionRevision = 0
  let restorationToken = null

  function finishRestoration(status = 'ready', error = null) {
    onRestoration({ status, error })
  }

  function installSession(nextToken, user, signInRequestId = 0) {
    token = nextToken
    restorationToken = null
    loginRequestId = signInRequestId
    setSessionToken(token)
    setCurrentUserId(user.id)
    saveToken(token)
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
      if (current()) installSession(candidate, user)
    } catch (error) {
      if (!current()) return
      if (error.status === 401) {
        clearSignedInSession()
        finishRestoration()
      } else {
        finishRestoration('error', 'Could not restore your session. Please try again.')
      }
    }
  }

  function connect() {
    const revision = ++connectionRevision
    const unsubscribe = subscribeSessionInvalidation(() => {
      invalidatedThrough = ++lastRequestId
      clearSignedInSession()
      finishRestoration()
    })
    void retryRestoration()
    return () => {
      unsubscribe()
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

    const result = await api('/auth/signup', {
      method: 'POST',
      body: { fullName, email, password },
    })

    if (requestId <= invalidatedThrough) {
      throw new Error('Session changed. Please try again.')
    }

    updatePendingSignup({
      email: result.user.email,
      demoCode: result.demoCode,
    }, requestId)

    return result
  }

  async function verifyEmail(code) {
    const pending = pendingSignup

    if (!pending?.demoCode) {
      throw new Error('Please create an account first.')
    }

    const requestId = ++lastRequestId
    verificationRequestId = requestId

    const result = await api('/auth/verify', {
      method: 'POST',
      body: {
        email: pending.email,
        code,
      },
    })

    if (
      requestId <= invalidatedThrough ||
      pendingSignup !== pending
    ) {
      throw new Error('Session changed. Please try again.')
    }

    // Keep the email temporarily for the login form,
    // but clear the verification code from sessionStorage.
    updatePendingSignup({
      email: pending.email,
      demoCode: '',
    }, requestId)

    return result.user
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
    token = null
    loginRequestId = 0

    setSessionToken(null)
    setCurrentUserId(null)
    onCurrentUser(null)
    if (removeStoredToken) {
      restorationToken = null
      saveToken(null)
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

    return () => {
      if (loginRequestId > startedRequestId) return

      restorationRevision += 1
      invalidatedThrough = Math.max(invalidatedThrough, startedRequestId)
      clearSignedInSession()
      finishRestoration()
      if (pendingSignupRequestId > startedRequestId || verificationRequestId > invalidatedThrough) return
      if (pendingSignup?.demoCode && pendingSignup.email === email) return
      updatePendingSignup(null)
    }
  }

  return {
    connect,
    retryRestoration,
    signUp,
    verifyEmail,
    signIn,
    signInDemo,
    updateProfile,
    signOut,
    prepareResetSignOut,
  }
}
