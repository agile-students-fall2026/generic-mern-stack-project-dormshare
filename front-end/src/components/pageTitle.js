const routeLabels = {
  '/login': 'Sign in',
  '/signup': 'Create an account',
  '/forgot-password': 'Forgot password',
  '/reset-password': 'Reset password',
  '/verify-email': 'Verify email',
  '/setup-profile': 'Set up profile',
  '/profile': 'Your profile',
  '/browse': 'Browse items',
  '/listings': 'Your listings',
  '/listings/new': 'List an item',
  '/owner-dashboard': 'Owner activity',
  '/renter-dashboard': 'Your activity',
  '/inbox': 'Messages',
  '/booking-requests': 'Rental requests',
  '/requests-board': 'Community requests',
  '/quick-borrow': 'Quick Borrow',
  '/report': 'Report a problem',
  '/community-rules': 'Community rules',
  '/notifications': 'Notifications',
}

const detailLabels = [
  [/^\/browse\/[^/]+$/, 'Item details'],
  [/^\/users\/[^/]+\/reputation$/, 'Member reputation'],
  [/^\/listings\/[^/]+\/request$/, 'Request a rental'],
  [/^\/bookings\/[^/]+\/extension$/, 'Extend a rental'],
  [/^\/bookings\/[^/]+\/cancel$/, 'Cancel a rental'],
  [/^\/bookings\/[^/]+\/review$/, 'Leave a review'],
  [/^\/bookings\/[^/]+$/, 'Rental details'],
  [/^\/handoff\/[^/]+$/, 'Pickup and return'],
  [/^\/report\/submitted\/[^/]+$/, 'Report submitted'],
]

// Keep names, messages, addresses and other route data out of browser tabs.
export function pageTitle({ pathname, search = '' }) {
  const path = pathname.toLowerCase().replace(/\/$/, '') || '/'
  if (path === '/') return 'DormShare | Borrow and share nearby'

  let label = routeLabels[path]
  if (path === '/requests') {
    const params = new URLSearchParams(search)
    label = params.has('new') ? 'Post a request' : params.get('request') ? 'Request details' : 'Community requests'
  }
  label ??= detailLabels.find(([pattern]) => pattern.test(path))?.[1] ?? 'Page not found'
  return `${label} | DormShare`
}
