import { normalizeReferencePhoto } from '../../../shared/referencePhotoRedirects.mjs'
import referencePhotos from '../data/reference-photos.json'
import './ReferencePhotoCredit.css'

function ReferencePhotoCredit({ image, compact = false }) {
  const photo = referencePhotos.find((reference) => reference.image === normalizeReferencePhoto(image))
  if (!photo) return null

  if (compact) {
    return (
      <span className="ds-reference-photo-badge">
        Reference photo
        <span className="ds-reference-photo-description">. Illustrative image. It does not show the owner's exact item or condition.</span>
      </span>
    )
  }

  return (
    <p className="ds-reference-photo-credit">
      <strong>Reference photo</strong> · Image by <a href={photo.sourceUrl}>{photo.author}</a>
      {' · '}{photo.licenseUrl ? <a href={photo.licenseUrl}>{photo.license}</a> : photo.license}
      <span className="ds-reference-photo-note">Resized for display. Illustrative image. It does not show the owner's exact item or condition. Confirm the model, condition and included accessories with the owner.</span>
    </p>
  )
}

export default ReferencePhotoCredit
