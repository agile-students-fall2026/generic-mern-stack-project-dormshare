import assert from 'node:assert/strict'
import { test } from 'node:test'
import { returnPathOf, safeReturnPath } from '../src/context/returnTo.js'
import { navigationState } from '../src/components/navigationState.js'

test('a protected page, its query and its hash are kept for after sign-in (#307)', () => {
  const location = { pathname: '/inbox', search: '?source=review', hash: '#latest' }
  assert.equal(returnPathOf(location), '/inbox?source=review#latest')
  assert.equal(safeReturnPath('/inbox?source=review#latest'), '/inbox?source=review#latest')
  assert.equal(safeReturnPath('/bookings/12/extension'), '/bookings/12/extension')
})

test('only same-site destinations other than the sign-in pages are followed (#307)', () => {
  for (const unsafe of [
    undefined, null, 42, '', 'inbox', '//evil.example/inbox', 'https://evil.example/', '/\\evil.example',
    '/inbox\nSet-Cookie: x', '/', '/login', '/signup', '/setup-profile', '/login?next=/inbox', '/verify-email', '/reset-password', '/forgot-password', `/${'a'.repeat(2100)}`,
  ]) {
    assert.equal(safeReturnPath(unsafe), null, String(unsafe))
  }
})

test('the header stays neutral until a stored session has been checked (#307)', () => {
  assert.equal(navigationState({ status: 'restoring' }, null), 'pending')
  assert.equal(navigationState({ status: 'error' }, null), 'pending')
  assert.equal(navigationState({ status: 'ready' }, null), 'signed-out')
  assert.equal(navigationState({ status: 'ready' }, { id: 'u' }), 'signed-in')
})
