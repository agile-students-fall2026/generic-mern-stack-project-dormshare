import { useContext, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AuthContext } from '../context/AuthContext'
import { returnPathOf } from '../context/returnTo.js'
import { fetchMessageReference, startConversation } from '../services/chatApi'

// Opens the chat with another student about a listing, starting one if needed, and
// shows the server's message if that isn't allowed.
function MessageButton({ listingId, participantId, sourceRequestId, reference, className = 'ds-button ds-button--secondary', children }) {
  const navigate = useNavigate()
  const location = useLocation()
  const { currentUser } = useContext(AuthContext)
  const active = useRef(false)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState(null)

  const handleClick = async () => {
    if (opening) return
    setOpening(true)
    setError(null)
    try {
      const source = reference ?? { type: 'listing', id: Number(listingId) }
      const conversation = await startConversation({ listingId, participantId, ...(listingId == null ? { reference: source } : {}) })
      const draftReference = await fetchMessageReference(conversation.id, source)
      if (!active.current) return
      navigate(`/inbox?conversation=${conversation.id}${sourceRequestId ? `&request=${sourceRequestId}` : ''}`, { state: { draftReference, entryId: crypto.randomUUID() } })
    } catch (startError) {
      if (!active.current) return
      setError(startError)
      setOpening(false)
    }
  }

  if (!currentUser) return <Link className={className} to="/login" state={{ from: returnPathOf(location), reason: 'send messages' }}>Sign in to message</Link>

  return (
    <>
      <button type="button" className={className} disabled={opening} onClick={handleClick}>
        {opening ? 'Opening chat...' : children}
      </button>
      {error && <p className="ds-feedback ds-feedback--error" role="alert">Could not open the chat. {error.message}</p>}
    </>
  )
}

export default MessageButton
