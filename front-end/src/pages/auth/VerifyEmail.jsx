import { validEmail } from '../../context/email.js'
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AuthContext } from '../../context/AuthContext'
import { safeReturnPath } from '../../context/returnTo.js'
import '../../styles/accounts.css'

function VerifyEmail() {
  const { pendingSignup, verifyEmail, resendVerification } = useContext(AuthContext)
  const [code, setCode] = useState('')
  const [email, setEmail] = useState(pendingSignup?.email ?? '')
  const [editingEmail, setEditingEmail] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [working, setWorking] = useState('')
  const [now, setNow] = useState(Date.now)
  const mounted = useRef(false)
  const busy = useRef(false)
  const navigate = useNavigate()
  const destination = safeReturnPath(useLocation().state?.from)
  const accountState = destination ? { from: destination } : undefined
  const enteringEmail = !pendingSignup || pendingSignup.verified || editingEmail
  const invalidCode = feedback === 'invalid'
  const remaining = Math.max(0, Math.ceil(((pendingSignup?.resendAt ?? 0) - now) / 1000))
  const selectedRemaining = enteringEmail && email.trim().toLowerCase() !== pendingSignup?.email ? 0 : remaining

  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  async function handleSubmit(event) {
    event.preventDefault()
    if (busy.current) return
    if (!/^\d{6}$/.test(code)) {
      const codeInput = event.currentTarget.elements.code
      flushSync(() => {
        setFeedback('invalid')
        setErrorMessage('Please enter a 6-digit code.')
      })
      codeInput.focus()
      return
    }
    busy.current = true
    setWorking('verify')
    setFeedback('')
    setErrorMessage('')
    try {
      await verifyEmail(code)
      if (mounted.current) navigate('/login', { replace: true, state: accountState })
    } catch (error) {
      if (mounted.current) {
        setFeedback('invalid')
        setErrorMessage(error.message || 'Could not verify your email.')
      }
    } finally {
      busy.current = false
      if (mounted.current) setWorking('')
    }
  }

  async function handleResend(event) {
    event.preventDefault()
    if (busy.current || selectedRemaining > 0) return
    if (enteringEmail && !validEmail(email.trim().toLowerCase())) {
      setFeedback('resend-error')
      setErrorMessage('Please enter a valid email address.')
      return
    }
    busy.current = true
    setWorking('resend')
    setFeedback('')
    setErrorMessage('')
    try {
      const result = await resendVerification(enteringEmail ? email : undefined)
      if (mounted.current) {
        setEditingEmail(false)
        setCode('')
        setFeedback(result.message)
        setNow(Date.now())
      }
    } catch (error) {
      if (mounted.current) {
        setFeedback('resend-error')
        setErrorMessage(error.message || 'Could not request a verification email. Please try again.')
        setNow(Date.now())
      }
    } finally {
      busy.current = false
      if (mounted.current) setWorking('')
    }
  }

  return (
    <main className="ds-page ds-account ds-account--form">
      <section className="ds-account-surface">
        <Link className="ds-text-link" to="/login" state={accountState}>Back to sign in</Link>
        <h1 className="ds-heading">Verify your email</h1>
        {enteringEmail ? (
          <>
            <p className="ds-account-help">Enter the email you used to create your account. We can send another verification code.</p>
            <form className="ds-account-form" onSubmit={handleResend}>
              <div className="ds-account-field">
                <label htmlFor="verificationEmail">Email</label>
                <input className="ds-field" id="verificationEmail" name="email" type="email" autoComplete="email"
                  value={email} onChange={(event) => { setEmail(event.target.value); setErrorMessage('') }}
                  disabled={Boolean(working)} maxLength={254} required />
              </div>
              <div className="ds-account-actions">
                <button className="ds-button ds-button--primary" type="submit" disabled={Boolean(working) || selectedRemaining > 0}>
                  {working === 'resend' ? 'Requesting code...' : selectedRemaining > 0 ? `Resend in ${selectedRemaining}s` : 'Send verification code'}
                </button>
                {pendingSignup?.email && !pendingSignup.verified && (
                  <button className="ds-text-link" type="button" disabled={Boolean(working)} onClick={() => {
                    setEditingEmail(false); setFeedback(''); setErrorMessage('')
                  }}>Back to code entry</button>
                )}
              </div>
            </form>
          </>
        ) : (
          <>
            <p className="ds-account-help">Check <strong>{pendingSignup.email}</strong> for your six-digit verification code. Codes expire after 15 minutes.</p>
            {pendingSignup.delivery === 'failed' && (
              <p className="ds-account-error" role="alert">Your account was created, but we could not send the email. Use Resend code when it becomes available.</p>
            )}
            <form className="ds-account-form" onSubmit={handleSubmit}>
              <div className="ds-account-field">
                <label htmlFor="code">Verification code</label>
                <input className="ds-field" id="code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code"
                  value={code} onChange={(event) => { setCode(event.target.value); setFeedback(''); setErrorMessage('') }}
                  disabled={Boolean(working)} aria-invalid={invalidCode || undefined}
                  aria-describedby={invalidCode ? 'verification-code-help verification-code-error' : 'verification-code-help'}
                  maxLength={6} required />
                <p id="verification-code-help" className="ds-account-help">Enter the six-digit code from your email.</p>
                {invalidCode && <p id="verification-code-error" className="ds-account-error" role="alert">{errorMessage}</p>}
              </div>
              <div className="ds-account-actions">
                <button className="ds-button ds-button--primary" type="submit" disabled={Boolean(working)}>
                  {working === 'verify' ? 'Verifying...' : 'Verify email'}
                </button>
                <button className="ds-button ds-button--secondary" type="button" onClick={handleResend}
                  disabled={Boolean(working) || remaining > 0}>
                  {working === 'resend' ? 'Requesting code...' : remaining > 0 ? `Resend in ${remaining}s` : 'Resend code'}
                </button>
              </div>
            </form>
            <p className="ds-account-help">No email yet? Check your spam folder, then request another code.</p>
            <button className="ds-text-link" type="button" disabled={Boolean(working)} onClick={() => {
              setEmail(pendingSignup.email); setEditingEmail(true); setFeedback(''); setErrorMessage('')
            }}>Use a different email</button>
          </>
        )}
        {errorMessage && !invalidCode && <p className="ds-account-error" role="alert">{errorMessage}</p>}
        <div role="status">
          {feedback && !['invalid', 'resend-error'].includes(feedback) && <p className="ds-feedback">{feedback}</p>}
        </div>
      </section>
    </main>
  )
}

export default VerifyEmail
