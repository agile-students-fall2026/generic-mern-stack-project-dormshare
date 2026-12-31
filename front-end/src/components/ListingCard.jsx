import { Link, useLocation } from 'react-router-dom'
import ListingImage from './ListingImage.jsx'
import { useContext } from 'react'
import { returnPathOf } from '../context/returnTo.js'
import { AuthContext } from '../context/AuthContext'
import SaveListingButton from './SaveListingButton.jsx'
import ReferencePhotoCredit from './ReferencePhotoCredit.jsx'

function ListingCard({ listing }) {
  const { currentUser } = useContext(AuthContext)
  const location = useLocation()
  return (
    <article className="ds-listing-card">
      <Link className="ds-listing-media" to={`/browse/${listing.id}`} state={{ browseFrom: returnPathOf(location) }} aria-label={`View ${listing.title}`}>
        <ListingImage
          listingId={listing.id}
          src={listing.image}
          alt={listing.title}
          width={240}
          height={240}
          loading="lazy"
        />
      </Link>
      <div className="ds-listing-content">
        <div className="ds-listing-meta">
          <p className="ds-listing-category">{listing.category}</p>
          <ReferencePhotoCredit image={listing.image} compact />
        </div>
        <h2>
          <Link to={`/browse/${listing.id}`} state={{ browseFrom: returnPathOf(location) }}>
            {listing.title}
          </Link>
        </h2>
        <p className="ds-listing-description">{listing.description}</p>
        <div className="ds-listing-footer">
          <p className="ds-listing-price">${listing.price.toFixed(2)} <span>/ day</span></p>
          {String(listing.ownerId) !== String(currentUser?.id) && (
            <SaveListingButton listing={listing} />
          )}
        </div>
      </div>
    </article>
  )
}

export default ListingCard
