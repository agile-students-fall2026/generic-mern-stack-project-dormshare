import { useEffect, useMemo, useRef, useState } from 'react'
import { photoTypes, validatePhotoFile } from '../pages/listings/listingForm.js'

const accept = photoTypes.join(',')

// Optional listing photo (#290). A listing can always be saved without one. "Take photo" asks
// phones to open the camera; browsers without camera capture just open the file picker.
// Cancelling the picker or denying camera permission changes nothing.
function ListingPhotoField({ currentImage, value, onChange, disabled, error }) {
  const chooseInput = useRef(null)
  const cameraInput = useRef(null)
  const [localError, setLocalError] = useState('')

  const previewUrl = useMemo(() => (value.file ? URL.createObjectURL(value.file) : ''), [value.file])
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])

  function handleFile(event) {
    const file = event.target.files?.[0]
    event.target.value = '' // lets the same photo be chosen again after removing it
    if (!file) return
    const problem = validatePhotoFile(file)
    setLocalError(problem)
    if (!problem) onChange({ file, remove: false })
  }

  const hasSaved = Boolean(currentImage) && !value.remove
  const shown = previewUrl || (hasSaved ? currentImage : '')
  const message = localError || error

  return (
    <fieldset className="ds-listing-photo" disabled={disabled}>
      <legend>Photo (optional)</legend>
      {shown
        ? <img className="ds-listing-photo-preview" src={shown} alt="Selected item" />
        : <p className="ds-listing-photo-empty">No photo. A placeholder is shown instead.</p>}
      <div className="ds-management-actions">
        <button className="ds-button ds-button--secondary" type="button" onClick={() => chooseInput.current?.click()}>
          {shown ? 'Replace photo' : 'Choose photo'}
        </button>
        <button className="ds-button ds-button--secondary" type="button" onClick={() => cameraInput.current?.click()}>
          Take photo
        </button>
        {shown && (
          <button
            className="ds-button ds-button--secondary"
            type="button"
            onClick={() => { setLocalError(''); onChange({ file: null, remove: hasSaved || value.remove }) }}
          >
            Remove photo
          </button>
        )}
      </div>
      <input ref={chooseInput} className="ds-visually-hidden" type="file" accept={accept} onChange={handleFile} tabIndex={-1} aria-label="Choose a photo from your device" />
      <input ref={cameraInput} className="ds-visually-hidden" type="file" accept={accept} capture="environment" onChange={handleFile} tabIndex={-1} aria-label="Take a photo with your camera" />
      {message && <span className="ds-listing-field-error" role="alert">{message}</span>}
      <p className="ds-listing-photo-help">JPEG, PNG or WebP, up to 5 MB. Location data is removed from photos.</p>
    </fieldset>
  )
}

export default ListingPhotoField
