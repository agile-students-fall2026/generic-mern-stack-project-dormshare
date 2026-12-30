import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatRatingSummary, getReputation } from '../services/reviews.js'

// A user's average rating and review count, linking to their public reputation page.
// Shows nothing while loading or if the rating can't load, so the rest of the page
// is never held up by it.
function OwnerRating({ userId, itemFrom }) {
  const [summary, setSummary] = useState(null)

  useEffect(() => {
    let current = true
    getReputation(userId).then(
      (reputation) => { if (current) setSummary(formatRatingSummary(reputation)) },
      () => { if (current) setSummary(null) },
    )
    return () => { current = false }
  }, [userId])

  if (!summary) return null
  return (
    <Link
      className="ds-text-link ds-owner-rating"
      to={`/users/${encodeURIComponent(userId)}/reputation`}
      state={itemFrom ? { itemFrom } : undefined}
    >
      {summary.rated && <span className="ds-owner-rating-star" aria-hidden="true">★</span>}
      <span className="ds-owner-rating-text">{summary.text}</span>
    </Link>
  )
}

export default OwnerRating
