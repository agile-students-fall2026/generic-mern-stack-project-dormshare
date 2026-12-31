import { rangeUnavailable } from '../../../../shared/availability.mjs'
import { AvailabilityCalendar } from '../../components/AvailabilityCalendar.jsx'
import { useListingAvailability } from '../../hooks/useListingAvailability.js'
import { useContext, useEffect, useLayoutEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  getUser,
} from '../../services/bookings'
import ListingImage from '../../components/ListingImage.jsx'
import ReferencePhotoCredit from '../../components/ReferencePhotoCredit.jsx'
import { cacheListing } from '../../services/mockDataService.js'
import { getPublicListing } from '../../services/publicListings.js'
import SaveListingButton, { SavedItemsStatus } from '../../components/SaveListingButton.jsx'
import { AuthContext } from '../../context/AuthContext'
import { browseReturnPath, listingDateDraft, listingDetailsPath } from './listingNavigation.js'
import Icon from '../../components/Icon.jsx'
import MessageButton from '../../components/MessageButton.jsx'
import OwnerRating from '../../components/OwnerRating.jsx'
import './itemDetails.css'

function ItemDetails() {
  const { id } = useParams()
  return <ItemDetailsRequest key={id} id={id} />
}

function ItemDetailsRequest({ id }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)

  useEffect(() => {
    let current = true
    getPublicListing(id)
      .then((listing) => {
        if (!current) return
        // The booking form and report flow still read from this cache.
        cacheListing(listing)
        setResult({ listing })
      })
      .catch((error) => { if (current) setResult({ error }) })
    return () => { current = false }
  }, [id, attempt])

  if (!result) {
    return <main className="ds-page ds-item-details"><p className="ds-status" role="status">Loading item...</p></main>
  }

  if (result.error) {
    const unavailable = result.error.status === 404
    return (
      <main className="ds-page ds-item-details">
        <section className={`ds-feedback${unavailable ? '' : ' ds-feedback--error'}`}>
        {unavailable ? (
          <>
            <h1 className="ds-heading">Item unavailable</h1>
            <p>This listing could not be found or is no longer published.</p>
          </>
        ) : (
          <>
            <h1 className="ds-heading">Could not load item</h1>
            <p role="alert">{result.error.message}</p>
            <button className="ds-button ds-button--secondary" type="button" onClick={() => {
              setResult(null)
              setAttempt((value) => value + 1)
            }}>Try again</button>
          </>
        )}
        <Link className="ds-text-link" to="/browse"><Icon name="arrowLeft" />Back to browse</Link>
        </section>
      </main>
    )
  }

  return <ListingDetails listing={result.listing} />
}

function ListingDetails({ listing }) {
  const availability = useListingAvailability(listing.id)
  const navigate = useNavigate()
  const location = useLocation()
  const { currentUser } = useContext(AuthContext)
  const browsePath = browseReturnPath(new URLSearchParams(location.search).get('browseFrom')) ?? browseReturnPath(location.state?.browseFrom) ?? '/browse'
  // Local updates keep calendar focus immediate. Write the URL before painting the draft.
  const [draft, setDraft] = useState(() => listingDateDraft(location.search))
  const { startDate, endDate } = draft
  const itemPath = listingDetailsPath(listing.id, { startDate, endDate, browseFrom: browsePath })
  useLayoutEffect(() => {
    if (`${location.pathname}${location.search}` !== itemPath) {
      navigate(itemPath, { replace: true, state: location.state })
    }
  }, [itemPath, location.pathname, location.search, location.state, navigate])
  const [error, setError] = useState('')
  const owner = getUser(listing.ownerId)
  const isOwnListing = Boolean(currentUser && String(listing.ownerId) === String(currentUser.id))

  const today = new Date()
  const todayString =
    `${today.getFullYear()}-` +
    `${String(today.getMonth() + 1).padStart(2, '0')}-` +
    `${String(today.getDate()).padStart(2, '0')}`

  const days =
    startDate && endDate
      ? (new Date(endDate) - new Date(startDate)) / 86400000
      : 0

  const pickupInvalid = Boolean(error && (!startDate || startDate < todayString))
  const returnInvalid = Boolean(error && (!endDate || (startDate && endDate <= startDate)))
  const unavailableRange = Boolean(startDate && endDate && rangeUnavailable(availability.ranges, startDate, endDate))

  function changeDates(dates) {
    setDraft((current) => ({ ...current, ...dates }))
    setError('')
  }

  function handleRequest(event) {
    event.preventDefault()

    // A complete guest selection must be usable before sending someone through sign-in.
    if (!currentUser && !startDate && !endDate) {
      navigate('/login', { state: { from: `/listings/${listing.id}/request`, reason: 'request a rental' } })
      return
    }

    if (isOwnListing) {
      return
    }

    if (!startDate || !endDate) {
      setError('Select both pickup and return dates.')
      return
    }

    if (startDate < todayString) {
      setError('Pickup cannot be in the past.')
      return
    }

    if (endDate <= startDate) {
      setError('Return must be after pickup.')
      return
    }

    if (!availability.ready) {
      setError(availability.error ? 'Could not check availability. Retry the check before continuing.' : 'Wait for the availability check before continuing.')
      return
    }

    if (rangeUnavailable(availability.ranges, startDate, endDate)) {
      setError('Those dates are unavailable. Choose a different range or retry availability.')
      return
    }
    setError('')

    const query = new URLSearchParams({
      start: startDate,
      end: endDate,
    })

    const destination = `/listings/${listing.id}/request?${query.toString()}`
    if (!currentUser) navigate('/login', { state: { from: destination, reason: 'request a rental' } })
    else navigate(destination)
  }

  return (
    <main className="ds-page ds-item-details">
      <Link className="ds-text-link ds-back-link" to={browsePath}>
        <Icon name="arrowLeft" />Back to browse
      </Link>

      <div className="ds-item-layout">
        <section className="ds-item-content" aria-labelledby="item-title">
          <p className="ds-item-category">{listing.category}</p>
          <h1 className="ds-heading" id="item-title">{listing.title}</h1>
          <div className="ds-item-image">
            <ListingImage
              listingId={listing.id}
              src={listing.image}
              alt={listing.title}
              width={480}
              height={480}
            />
          </div>

          <ReferencePhotoCredit image={listing.image} />

          <div className="ds-item-owner">
            <span className="ds-owner-icon"><Icon name="profile" size={22} /></span>
            <div className="ds-item-owner-text">
              <p>Listed by <strong>{listing.ownerName ?? owner?.name ?? 'Community member'}</strong></p>
              <OwnerRating userId={listing.ownerId} itemFrom={itemPath} />
            </div>
          </div>

          <section className="ds-item-section" aria-labelledby="item-description-heading">
            <h2 id="item-description-heading">About this item</h2>
            <p>{listing.description}</p>
          </section>
          <section className="ds-item-section" aria-labelledby="rental-terms-heading">
            <h2 id="rental-terms-heading">Rental terms</h2>
            <p>{listing.rentalTerms}</p>
          </section>
        </section>

        <aside className="ds-rental-panel" aria-label="Rental details">
          <p className="ds-detail-price">${listing.price.toFixed(2)} <span>/ day</span></p>

          {isOwnListing ? (
            <div className="ds-feedback">
              <h2>Your listing</h2>
              <p>This is your listing. Other members can request to rent it.</p>
              <Link className="ds-text-link" to="/listings">Manage your listings</Link>
            </div>
          ) : (
            <>
              <SavedItemsStatus />
              <div className="ds-rental-actions">
                <SaveListingButton listing={listing} />
                <MessageButton listingId={listing.id} participantId={listing.ownerId}>
                  Message {owner?.name ?? 'owner'}
                </MessageButton>
              </div>
              {!currentUser && <p className="ds-rental-note">Browse dates and prices freely. Sign in to contact the owner or request this item.</p>}
              <form className="ds-rental-form" onSubmit={handleRequest}>
                <h2>Select rental dates</h2>
                <div className="ds-date-fields">
                  <label htmlFor="rental-start">
                    Pickup date
                    <input
                      className="ds-field"
                      id="rental-start"
                      type="date"
                      required
                      min={todayString}
                      value={startDate}
                      aria-invalid={pickupInvalid || undefined}
                      aria-describedby={pickupInvalid ? 'rental-dates-error' : undefined}
                      onChange={(event) => {
                        changeDates({ startDate: event.target.value, endDate })
                      }}
                    />
                  </label>
                  <label htmlFor="rental-end">
                    Return date
                    <input
                      className="ds-field"
                      id="rental-end"
                      type="date"
                      required
                      min={startDate || todayString}
                      value={endDate}
                      aria-invalid={returnInvalid || undefined}
                      aria-describedby={returnInvalid ? 'rental-dates-error' : undefined}
                      onChange={(event) => {
                        changeDates({ startDate, endDate: event.target.value })
                      }}
                    />
                  </label>
                </div>

                <details className="ds-rental-calendar">
                  <summary>Check calendar availability</summary>
                  <AvailabilityCalendar availability={availability} startDate={startDate} endDate={endDate}
                    onChange={changeDates} />
                </details>
                {availability.error && <p className="ds-date-error ds-rental-availability-state" role="alert">Could not check availability. <button type="button" className="ds-text-link" onClick={availability.retry}>Retry availability</button></p>}
                {!availability.ready && !availability.error && <p className="ds-rental-note ds-rental-availability-state" role="status">Checking available dates...</p>}
                {days > 0 && (
                  <p className="ds-rental-estimate" aria-live="polite">
                    {days} {days === 1 ? 'day' : 'days'} · Estimated total: $
                    {(days * listing.price).toFixed(2)}
                  </p>
                )}
                {startDate && endDate && rangeUnavailable(availability.ranges, startDate, endDate) && <p className="ds-date-error" role="alert">Those dates are unavailable. Choose a different range.</p>}
                {error && <p className="ds-date-error" id="rental-dates-error" role="alert">{error}</p>}
                <button className="ds-button ds-button--primary" type="submit" disabled={unavailableRange || (Boolean(currentUser) && !availability.ready)} formNoValidate={!currentUser}>{currentUser ? 'Request rental' : 'Sign in to request rental'}</button>
                <p className="ds-rental-note">Payment is arranged directly with the owner.</p>
              </form>
              <Link className="ds-text-link ds-report-link" to={currentUser ? `/report?listingId=${listing.id}` : '/login'} state={currentUser ? undefined : { from: `/report?listingId=${listing.id}`, reason: 'report a listing' }}>{currentUser ? 'Report this listing' : 'Sign in to report this listing'}</Link>
            </>
          )}
        </aside>
      </div>
    </main>
  )
}

export default ItemDetails
