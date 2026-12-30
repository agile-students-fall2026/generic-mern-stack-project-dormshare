import { useState } from 'react'
import { isDate, mergeRanges } from '../../../shared/availability.mjs'
import { updateListingAvailability } from '../services/listings.js'
import './AvailabilityCalendar.css'

export default function OwnerAvailability({ listing, onSaved }) {
  const [startDate, setStart] = useState('')
  const [endDate, setEnd] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const ranges = listing.unavailableDates ?? []
  async function save(next) {
    if (pending) return
    setPending(true)
    setError('')
    setMessage('')
    try {
      onSaved(await updateListingAvailability(listing.id, next))
      setStart('')
      setEnd('')
      setMessage('Availability saved.')
    } catch (failure) { setError(failure.message) }
    finally { setPending(false) }
  }
  return <details className="ds-owner-availability">
    <summary>Manage unavailable dates</summary>
    <p>Block pickup through the day before the item is available again. Existing bookings are preserved.</p>
    <ul>{ranges.map((range, index) => <li key={`${range.startDate}-${range.endDate}`}>
      {range.startDate} until {range.endDate} (available again)
      {' '}<button type="button" className="ds-text-link" disabled={pending} aria-label={`Remove unavailable dates ${range.startDate} to ${range.endDate}`} onClick={() => save(ranges.filter((_, i) => i !== index))}>Remove</button>
    </li>)}</ul>
    {!ranges.length && <p>No dates blocked by you.</p>}
    <form onSubmit={(event) => {
      event.preventDefault()
      if (!isDate(startDate) || !isDate(endDate) || endDate <= startDate) {
        setError('Choose valid dates with available-again after unavailable-from.')
        return
      }
      void save(mergeRanges([...ranges, { startDate, endDate }]))
    }} aria-busy={pending}>
      <label>Unavailable from<input className="ds-field" type="date" disabled={pending} required value={startDate} onChange={(event) => setStart(event.target.value)} /></label>
      <label>Available again<input className="ds-field" type="date" disabled={pending} required min={startDate || undefined} value={endDate} onChange={(event) => setEnd(event.target.value)} /></label>
      <button type="submit" className="ds-button ds-button--secondary" disabled={pending}>{pending ? 'Saving dates...' : 'Block dates'}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
  </details>
}
