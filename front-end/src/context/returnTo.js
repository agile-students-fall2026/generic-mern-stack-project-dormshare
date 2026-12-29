// Where to send someone after they sign in (#307). The destination comes from router state set
// by SessionBoundary, but a link or history entry could carry anything, so only same-site paths
// are followed and the sign-in pages themselves are never a destination.
const unusable = new Set(['/', '/login', '/signup', '/setup-profile', '/verify-email', '/forgot-password', '/reset-password'])

export function safeReturnPath(value) {
  if (typeof value !== 'string' || value.length > 2000 || !value.startsWith('/')) return null
  if (value.startsWith('//') || value.includes('\\') || [...value].some((char) => char.charCodeAt(0) < 32)) return null
  let url
  try {
    url = new URL(value, 'https://dormshare.invalid')
  } catch {
    return null
  }
  if (url.origin !== 'https://dormshare.invalid' || unusable.has(url.pathname)) return null
  return `${url.pathname}${url.search}${url.hash}`
}

export const returnPathOf = (location) => `${location.pathname}${location.search}${location.hash}`
