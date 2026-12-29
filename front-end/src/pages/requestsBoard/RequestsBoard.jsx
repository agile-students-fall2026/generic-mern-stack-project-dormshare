import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import RequestCard from './RequestCard'
import { answeredRequests, boardTab, fetchBoardRequests, fetchReferencedQuick } from '../../services/requestsBoard'
import './requestsBoard.css'
import '../../styles/messages.css'

const TABS = [['all', 'Community'], ['mine', 'My requests'], ['answered', 'Replies']]

// One community board. Older request types and saved filter URLs still work.
function RequestsBoard() {
  const [searchParams, setSearchParams] = useSearchParams()
  const type = boardTab(searchParams.get('tab'))
  const focusedQuick = /^quick-([1-9]\d*)$/.exec(searchParams.get('focus') ?? '')?.[1]
  const [attempt, setAttempt] = useState(0)
  // The last answer from the API, tagged with the tab and attempt it was for.
  const [result, setResult] = useState(null)
  const key = `${type}:${attempt}:${focusedQuick ?? ''}`

  useEffect(() => {
    let current = true
    const load = focusedQuick ? fetchReferencedQuick(focusedQuick) : fetchBoardRequests(type === 'answered' ? 'mine' : type)
    load.then(
      (requests) => { if (current) setResult({ key, requests: type === 'answered' ? answeredRequests(requests) : requests }) },
      (error) => { if (current) setResult({ key, error }) },
    )
    return () => { current = false }
  }, [type, attempt, key, focusedQuick])

  const loaded = result?.key === key ? result : null
  const requests = loaded?.requests ?? []

  return (
    <main className="ds-page ds-messages ds-request-board">
      <header className="request-board-header">
        <div>
          <h1 className="ds-heading">Requests</h1>
          <p>Help a neighbor find an item they could not find in Browse.</p>
        </div>
        <div className="request-actions">
          <Link to="/requests?new" className="ds-button ds-button--primary">
            Post a request
          </Link>
          <Link to="/browse" className="ds-button ds-button--secondary">
            Browse available items
          </Link>
        </div>
      </header>

      <div className="request-tabs" role="group" aria-label="Requests view">
        {TABS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={type === value || (value === 'all' && ['quick', 'item'].includes(type))}
            className="ds-button ds-button--secondary request-tab"
            onClick={() => setSearchParams(value === 'all' ? {} : { tab: value })}
          >
            {label}
          </button>
        ))}
      </div>

      {(focusedQuick || ['quick', 'item'].includes(type)) && (
        <p className="ds-feedback">
          {focusedQuick ? 'Viewing a linked request.' : 'Viewing a saved request filter.'}{' '}
          <Link to="/requests-board" className="ds-text-link">Show all community requests</Link>
        </p>
      )}

      {!loaded ? (
        <p className="ds-status" role="status">Loading requests...</p>
      ) : loaded.error ? (
        <>
          <p className="ds-feedback ds-feedback--error" role="alert">Could not load requests. {loaded.error.message}</p>
          <button type="button" className="ds-button ds-button--secondary" onClick={() => setAttempt((value) => value + 1)}>
            Retry
          </button>
        </>
      ) : requests.length === 0 ? (
        <section className="ds-message-surface">
          <h2>{focusedQuick ? 'This request is no longer available' : type === 'answered' ? 'No replies to show yet' : type === 'mine' ? 'You have no open requests' : 'No open community requests'}</h2>
          <p>{focusedQuick ? 'It may have expired or been closed. You can still read your conversation in Messages.' : type === 'answered' ? 'Offers and replies to your open requests will appear here. Direct messages are in Messages.' : type === 'mine' ? 'Ask for an item you could not find. Close your request once you have what you need.' : 'Requests from other members will appear here. You can browse available items or post your own request.'}</p>
          {(focusedQuick || type === 'answered') && <Link to="/inbox" className="ds-text-link">Open Messages</Link>}
        </section>
      ) : (
        <div className="request-board-grid">
          {requests.map((request) => (
            <RequestCard key={`${request.type}-${request.id}`} request={request} />
          ))}
        </div>
      )}
    </main>
  )
}

export default RequestsBoard
