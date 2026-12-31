import { useEffect, useRef } from 'react'

export default function DeleteListingDialog({ listing, pending, error, onCancel, onDelete }) {
  const dialog = useRef(null)
  const cancel = useRef(null)
  useEffect(() => {
    const opener = document.activeElement
    const element = dialog.current
    element.showModal()
    cancel.current.focus()
    return () => {
      element.close()
      if (opener?.isConnected) opener.focus()
    }
  }, [])

  return (
    <dialog ref={dialog} className="ds-listing-discard" aria-labelledby="listing-delete-heading" aria-describedby="listing-delete-description" aria-busy={pending} onCancel={(event) => {
      event.preventDefault()
      if (!pending) onCancel()
    }}>
      <h2 id="listing-delete-heading">Delete {listing.title}?</h2>
      <p id="listing-delete-description">This permanently removes the listing and its photo. You cannot undo it. Rental records, reviews and chat history will stay.</p>
      <p>Resolve rental requests and ongoing rentals before deleting.</p>
      {error && <p className="ds-feedback ds-feedback--error" role="alert">{error}</p>}
      {pending && <p role="status">Deleting listing...</p>}
      <div className="ds-management-actions">
        <button ref={cancel} className="ds-button ds-button--secondary" type="button" disabled={pending} onClick={onCancel}>Cancel</button>
        <button className="ds-button ds-button--primary" type="button" disabled={pending} onClick={onDelete}>{pending ? 'Deleting...' : 'Delete permanently'}</button>
      </div>
    </dialog>
  )
}
