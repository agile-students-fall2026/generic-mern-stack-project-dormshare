import { isDate } from '../../../../shared/availability.mjs'
import { safeReturnPath } from '../../context/returnTo.js'
import { listingCategories } from '../../data/options.js'

const parsePath = (value) => {
  const path = safeReturnPath(value)
  return path ? new URL(path, 'https://dormshare.invalid') : null
}

// Carry only public discovery filters, never arbitrary return queries.
export function browseReturnPath(value) {
  const url = parsePath(value)
  if (url?.pathname !== '/browse') return null
  const params = new URLSearchParams()
  const search = url.searchParams.get('search')?.slice(0, 200)
  const category = url.searchParams.get('category')
  const sort = url.searchParams.get('sort')
  if (search) params.set('search', search)
  if (listingCategories.includes(category)) params.set('category', category)
  if (['price-asc', 'price-desc', 'title'].includes(sort)) params.set('sort', sort)
  return `/browse${params.size ? `?${params}` : ''}`
}

export function listingDateDraft(search) {
  const params = new URLSearchParams(search)
  const start = params.get('start')
  const end = params.get('end')
  return { startDate: isDate(start) ? start : '', endDate: isDate(end) ? end : '' }
}

export function listingDetailsPath(id, { startDate, endDate, browseFrom } = {}) {
  if (!/^[1-9]\d*$/.test(String(id)) || !Number.isSafeInteger(Number(id))) return null
  const params = new URLSearchParams()
  if (isDate(startDate)) params.set('start', startDate)
  if (isDate(endDate)) params.set('end', endDate)
  const browse = browseReturnPath(browseFrom)
  if (browse && browse !== '/browse') params.set('browseFrom', browse)
  // Keep the dated destination within the shared sign-in return limit, even for encoded searches.
  if (`/browse/${id}?${params}`.length > 2000) params.delete('browseFrom')
  return `/browse/${id}${params.size ? `?${params}` : ''}`
}

export function itemReturnPath(value) {
  const url = parsePath(value)
  const id = url?.pathname.match(/^\/browse\/([1-9]\d*)$/)?.[1]
  return id ? listingDetailsPath(id, { ...listingDateDraft(url.search), browseFrom: url.searchParams.get('browseFrom') }) : null
}
