import { useContext } from 'react'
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
