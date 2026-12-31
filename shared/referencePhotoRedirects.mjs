// Exact legacy reference paths only. Never use request input as a redirect target.
export const referencePhotoRedirects = Object.freeze({
  "/listing-images/reference-owala-freesip-1b2138984743.webp": "/listing-images/reference-owala-freesip-d91ad01bd79e.webp",
  "/listing-images/reference-magnetic-powerbank-7ced1c9a1518.webp": "/listing-images/reference-magnetic-powerbank-aa65735e63b7.webp",
  "/listing-images/reference-clear-umbrella-60672018b15c.webp": "/listing-images/reference-clear-umbrella-aa68000c4f41.webp",
  "/listing-images/reference-stainless-steamer-18ad08763383.webp": "/listing-images/reference-stainless-steamer-d7697d2cef7b.webp"
})

export function normalizeReferencePhoto(image) {
  return Object.hasOwn(referencePhotoRedirects, image) ? referencePhotoRedirects[image] : image
}
