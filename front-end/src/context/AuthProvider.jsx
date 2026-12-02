import { useEffect, useState } from 'react'
import { AuthContext } from './AuthContext'
import {
  createAuthSession,
  readPendingSignup,
} from './authSession.js'

function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(null)
  const [pendingSignup, setPendingSignup] = useState(readPendingSignup)
  const [restoration, setRestoration] = useState({ status: 'restoring', error: null })

  const [authSession] = useState(() =>
    createAuthSession({
      onCurrentUser: setCurrentUser,
      onPendingSignup: setPendingSignup,
      onRestoration: setRestoration,
    })
  )

  useEffect(() => authSession.connect(), [authSession])

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        pendingSignup,
        restoration,
        ...authSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export default AuthProvider
