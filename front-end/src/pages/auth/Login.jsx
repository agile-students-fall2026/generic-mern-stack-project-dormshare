import { validEmail } from '../../context/email.js'

import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AuthContext } from '../../context/AuthContext'
import { safeReturnPath } from '../../context/returnTo.js'
import DemoLogin from './DemoLogin'
import '../../styles/accounts.css'

function Login() {
  const { signIn, pendingSignup } = useContext(AuthContext)
  const [message, setMessage] = useState('')
  const [emailError, setEmailError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [demoBusy, setDemoBusy] = useState(false)
  const mounted = useRef(false)
  const navigate = useNavigate()
  const location = useLocation()
  const destination = safeReturnPath(location.state?.from)
  const accountState = destination ? { from: destination } : undefined

  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function handleSubmit(event) {
    event.preventDefault()
    if (submitting || demoBusy) return

    const fields = event.currentTarget.elements
    const emailInput = fields.email
    const email = emailInput.value.trim().toLowerCase()
    const password = fields.password.value

    if (!validEmail(email)) {
      flushSync(() => setEmailError('Please enter a valid email address.'))
      emailInput.focus()
      return
    }

    setSubmitting(true)
    setEmailError('')
    setMessage('')

    try {
      const user = await signIn(email, password)
      if (mounted.current) {
        if (user.campusArea) navigate(destination ?? '/browse')
        else navigate('/setup-profile', destination ? { state: { from: destination } } : undefined)
      }
    } catch (error) {
      if (mounted.current) setMessage(error.message || 'Could not sign in.')
    } finally {
      if (mounted.current) setSubmitting(false)
    }
  }

  return (
    <main className="ds-page ds-account ds-account--form">
      <section className="ds-account-surface">
        <Link className="ds-text-link" to="/browse">Continue browsing</Link>
        <h1 className="ds-heading">Sign in</h1>
        <p className="ds-account-help">
          {destination ? 'Sign in to continue. We will return you to the page you chose.' : 'Sign in with your registered email and password.'}
        </p>

        <form className="ds-account-form" onSubmit={handleSubmit}>
          <div className="ds-account-field">
            <label htmlFor="loginEmail">Email</label>
            <input
              className="ds-field"
              id="loginEmail"
              name="email"
              type="email"
              autoComplete="username"
              disabled={demoBusy}
              placeholder="you@example.com"
              defaultValue={pendingSignup?.email ?? ''}
              onChange={() => { setEmailError(''); setMessage('') }}
              aria-invalid={Boolean(emailError) || undefined}
              aria-describedby={emailError ? 'login-email-error' : undefined}
              required
            />
            {emailError && (
              <p id="login-email-error" className="ds-account-error" role="alert">
                {emailError}
              </p>
            )}
          </div>

          <div className="ds-account-field">
            <label htmlFor="loginPassword">Password</label>
            <input
              className="ds-field"
              id="loginPassword"
              name="password"
              type="password"
              autoComplete="current-password"
              disabled={demoBusy}
              onChange={() => setMessage('')}
              required
            />
            <Link className="ds-text-link" to="/forgot-password" state={accountState}>Forgot password?</Link>
          </div>

          {message && <p className="ds-account-error" role="alert">{message}</p>}

          <div className="ds-account-actions">
            <button className="ds-button ds-button--primary" type="submit" disabled={submitting || demoBusy}>
              {submitting ? 'Signing in...' : 'Sign in'}
            </button>
            <Link className="ds-text-link" to="/signup" state={accountState}>Create account</Link>
            <Link className="ds-text-link" to="/verify-email" state={accountState}>Verify your email</Link>
          </div>
        </form>
      </section>
      <DemoLogin disabled={submitting} onBusyChange={setDemoBusy} onSignedIn={() => navigate(destination ?? '/browse')} />
    </main>
  )
}

export default Login
