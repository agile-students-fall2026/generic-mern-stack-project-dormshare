import { Link } from 'react-router-dom'

const labels = { listing: 'Listing', quick: 'Quick Borrow request', item: 'Item request' }

// The same card appears in the draft and sent history. Only drafts get a remove
// control; source details and availability come from the authenticated backend.
export default function MessageReference({ reference, onRemove }) {
  const label = labels[reference.type] ?? 'Source'
  return (
    <div className="ds-message-reference">
      {reference.available && reference.image && <img src={reference.image} alt="" />}
      <div>
        <span className="ds-message-meta">{label}</span>
        {reference.available ? (
          <Link className="ds-text-link" to={reference.href}>{reference.title}</Link>
        ) : <p>This source is no longer available.</p>}
      </div>
      {onRemove && (
        <button type="button" className="ds-button ds-button--secondary" aria-label={`Remove ${label.toLowerCase()} reference`} onClick={onRemove}>
          Remove
        </button>
      )}
    </div>
  )
}
