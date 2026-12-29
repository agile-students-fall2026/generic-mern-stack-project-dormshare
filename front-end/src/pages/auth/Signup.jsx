import { validEmail } from '../../context/email.js'

import { useContext, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AuthContext } from '../../context/AuthContext'
import { safeReturnPath } from '../../context/returnTo.js'
import '../../styles/accounts.css'

function Signup() {
  const { signUp } = useContext(AuthContext)
  const [invalidField, setInvalidField] = useState('')
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const navigate = useNavigate()
  const destination = safeReturnPath(useLocation().state?.from)
  const accountState = destination ? { from: destination } : undefined

  async function handleSubmit(event) {
    event.preventDefault()

    const fields = event.currentTarget.elements
    const fullName = fields.fullName.value.trim()
    const email = fields.email.value.trim().toLowerCase()
    const password = fields.password.value

    if (!fullName) {
      flushSync(() => setInvalidField('fullName'))
      fields.fullName.focus()
      return
    }

    if (!validEmail(email)) {
      flushSync(() => setInvalidField('email'))
      fields.email.focus()
      return
    }

    setSubmitting(true)
    setMessage('')

    try {
      await signUp(fullName, email, password)
      navigate('/verify-email', { state: accountState })
    } catch (error) {
      setMessage(error.message || 'Could not create your account.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="ds-page ds-account ds-account--form">
      <section className="ds-account-surface">
        <Link className="ds-text-link" to="/">Back</Link>
        <h1 className="ds-heading">Create an account</h1>
        <p className="ds-account-help">
          Create your DormShare account. We will email you a six-digit verification code
          before you sign in.
        </p>

        <form
          className="ds-account-form"
          onSubmit={handleSubmit}
          onChange={() => {
            setInvalidField('')
            setMessage('')
          }}
        >
          <div className="ds-account-field">
            <label htmlFor="fullName">Full name</label>
            <input
              className="ds-field"
              id="fullName"
              name="fullName"
              type="text"
              autoComplete="name"
              maxLength={80}
              aria-invalid={invalidField === 'fullName' || undefined}
              aria-describedby={invalidField === 'fullName' ? 'signup-name-error' : undefined}
              required
            />
            {invalidField === 'fullName' && (
              <p id="signup-name-error" className="ds-account-error" role="alert">
                Please enter your full name.
              </p>
            )}
          </div>

          <div className="ds-account-field">
            <label htmlFor="email">Email</label>
            <input
              className="ds-field"
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="name@example.com"
              aria-invalid={invalidField === 'email' || undefined}
              aria-describedby={invalidField === 'email' ? 'signup-email-error' : undefined}
              required
            />
            {invalidField === 'email' && (
              <p id="signup-email-error" className="ds-account-error" role="alert">
                Please enter a valid email address.
              </p>
            )}
          </div>

          <div className="ds-account-field">
            <label htmlFor="password">Password</label>
            <input
              className="ds-field"
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              aria-describedby="signup-password-help"
              minLength={8}
              maxLength={128}
              required
            />
            <p id="signup-password-help" className="ds-account-help">
              Use at least eight characters.
            </p>
          </div>

          {message && (
            <p className="ds-account-error" role="alert">{message}</p>
          )}

          <div className="ds-account-actions">
            <button
              className="ds-button ds-button--primary"
              type="submit"
              disabled={submitting}
            >
              {submitting ? 'Creating account...' : 'Create account'}
            </button>
            <Link className="ds-text-link" to="/login" state={accountState}>Sign in instead</Link>
          </div>
        </form>
      </section>
    </main>
  )
}

export default Signup
