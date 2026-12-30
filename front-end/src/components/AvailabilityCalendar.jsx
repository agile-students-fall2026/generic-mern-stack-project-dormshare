import { useId, useLayoutEffect, useRef, useState } from 'react'
import { isDate, rangeUnavailable } from '../../../shared/availability.mjs'
import './AvailabilityCalendar.css'

const isoDate = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

// The return boundary may be used even when the next rental starts that day.
export function AvailabilityCalendar({ availability, startDate, endDate, onChange }) {
  const heading = useId()
  const [view, setView] = useState(() => ({ startDate, endDate, month: new Date(`${isDate(startDate) ? startDate.slice(0, 7) + '-01' : isoDate(new Date()).slice(0, 7) + '-01'}T12:00:00`) }))
  // Follow edited dates once. Month navigation stays independent until another date changes.
  if (view.startDate !== startDate || view.endDate !== endDate) {
    const changedDate = view.endDate !== endDate && isDate(endDate) ? endDate : startDate
    setView({ startDate, endDate, month: isDate(changedDate) ? new Date(`${changedDate.slice(0, 7)}-01T12:00:00`) : view.month })
  }
  const { month } = view
  const [choosingReturn, setChoosingReturn] = useState(false)
  const returnControl = useRef(null)
  const focusReturn = useRef(false)
  const today = isoDate(new Date())
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const blank = new Date(month.getFullYear(), month.getMonth(), 1).getDay()
  const pickingReturn = choosingReturn && isDate(startDate)
  useLayoutEffect(() => {
    if (focusReturn.current && pickingReturn) {
      focusReturn.current = false
      returnControl.current?.focus()
    }
  }, [pickingReturn, startDate])
  const moveMonth = (offset) => setView((current) => ({ ...current, month: new Date(current.month.getFullYear(), current.month.getMonth() + offset, 1, 12) }))
  return (
    <section className="ds-availability" aria-labelledby={heading}>
      <h3 id={heading}>Item availability</h3>
      {!availability.ready && !availability.error && <p role="status">Checking available dates...</p>}
      {availability.error && <p role="alert">Could not refresh availability. <button type="button" className="ds-text-link" onClick={availability.retry}>Retry availability</button></p>}
      <p className="ds-availability-note">Grey dates are booked or unavailable. You can return an item on the first day of its next unavailable period.</p>
      <div className="ds-availability-controls">
        <button type="button" onClick={() => setChoosingReturn(false)} aria-pressed={!pickingReturn}>Choose pickup</button>
        <button ref={returnControl} type="button" onClick={() => setChoosingReturn(true)} disabled={!isDate(startDate)} aria-pressed={pickingReturn}>Choose return</button>
      </div>
      <div className="ds-availability-month">
        <button type="button" aria-label="Previous month" onClick={() => moveMonth(-1)}>‹</button>
        <strong aria-live="polite">{month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</strong>
        <button type="button" aria-label="Next month" onClick={() => moveMonth(1)}>›</button>
      </div>
      <div className="ds-availability-grid" aria-label={pickingReturn ? 'Choose return date' : 'Choose pickup date'}>
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((name) => <span className="ds-availability-weekday" key={name}>{name}</span>)}
        {Array.from({ length: blank }, (_, index) => <span key={`blank-${index}`} />)}
        {Array.from({ length: days }, (_, index) => {
          const date = isoDate(new Date(month.getFullYear(), month.getMonth(), index + 1, 12))
          const blocked = availability.ranges.find((range) => range.startDate <= date && date < range.endDate)
          const unavailable = pickingReturn
            ? date <= startDate || rangeUnavailable(availability.ranges, startDate, date)
            : Boolean(blocked)
          const disabled = !availability.ready || date < today || unavailable
          const selected = date === startDate || date === endDate
          const reason = blocked?.reason === 'booked' ? 'Booked' : blocked ? 'Unavailable' : 'Available'
          const returnBoundary = pickingReturn && blocked && !unavailable
          return <button type="button" key={date} disabled={disabled}
            className={`${blocked ? 'ds-day-unavailable' : ''} ${selected ? 'ds-day-selected' : ''}`.trim()}
            aria-label={`${date}: ${returnBoundary ? 'Available for return only' : reason}${date === startDate ? ', selected pickup' : date === endDate ? ', selected return' : ''}`}
            aria-pressed={selected}
            onClick={() => {
              if (pickingReturn) onChange({ startDate, endDate: date })
              else {
                focusReturn.current = true
                onChange({ startDate: date, endDate: endDate > date && !rangeUnavailable(availability.ranges, date, endDate) ? endDate : '' })
                setChoosingReturn(true)
              }
            }}>{index + 1}</button>
        })}
      </div>
      <p className="ds-availability-note" role="status">{pickingReturn ? 'Choose a return date.' : 'Choose a pickup date.'} You can also type dates in the fields.</p>
    </section>
  )
}
