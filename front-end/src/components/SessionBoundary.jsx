import { useContext, useState } from 'react'
import { Navigate, Outlet } from 'react-router-dom'
import { AuthContext } from '../context/AuthContext'

export default function SessionBoundary({ requireUser = false }) {
  const { currentUser, restoration, retryRestoration, signOut } = useContext(AuthContext)

  if (restoration.status !== 'ready') {
    return (
      <main className="ds-page ds-account ds-account--form">
        <section className="ds-account-surface">
          {restoration.status === 'restoring' ? <p role="status">Restoring your session...</p> : <>
            <p role="alert">{restoration.error}</p>
            <div className="ds-account-actions">
              <button className="ds-button ds-button--primary" type="button" onClick={retryRestoration}>Try again</button>
              <button className="ds-button ds-button--secondary" type="button" onClick={signOut}>Continue signed out</button>
            </div>
          </>}
        </section>
      </main>
    )
  }

  if (requireUser && !currentUser) return <Navigate to="/login" replace />
  return <Outlet />
}

// Welcome, Login and Signup are only for people who are not signed in (#307). Someone who opens
// them with a live session goes straight to the app. The check uses the user present when the page
// first appears, so signing in from the page still follows that page's own redirect (for example
// to profile setup). Wrap these pages in a SessionBoundary so the session is restored first.
export function GuestOnly({ children }) {
  const { currentUser } = useContext(AuthContext)
  const [signedInOnArrival] = useState(() => Boolean(currentUser))
  return signedInOnArrival ? <Navigate to="/browse" replace /> : children
}
