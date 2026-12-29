export function validateListingForm(form) {
  const errors = {}
  if (!form.title.trim()) errors.title = 'Enter an item name.'
  if (!form.category) errors.category = 'Choose a category.'
  if (!form.description.trim()) errors.description = 'Describe your item.'
  if (!form.price.trim() || !Number.isFinite(Number(form.price)) || Number(form.price) < 0) {
    errors.price = 'Enter a price of $0 or more.'
  }
  if (!form.rentalTerms.trim()) errors.rentalTerms = 'Add the rental terms.'
  return errors
}

export const photoTypes = ['image/jpeg', 'image/png', 'image/webp']
export const maxPhotoBytes = 5 * 1024 * 1024

// Quick check before uploading. The server validates the real image content again.
export function validatePhotoFile(file) {
  if (!file) return ''
  if (!photoTypes.includes(file.type)) return 'Choose a JPEG, PNG or WebP photo.'
  if (file.size > maxPhotoBytes) return 'Choose a photo smaller than 5 MB.'
  if (file.size === 0) return 'That photo is empty. Choose another one.'
  return ''
}

// Scrolls the listing form into view and focuses its first field (#303). Motion is skipped for
// people who ask for reduced motion. Takes the element and matchMedia so it is easy to test.
export function revealListingForm(form, matchMedia, animate = true) {
  if (!form) return
  const reduceMotion = Boolean(matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)
  form.scrollIntoView?.({ behavior: reduceMotion || !animate ? 'auto' : 'smooth', block: 'start' })
  form.querySelector?.('input[name="title"]')?.focus({ preventScroll: true })
}
