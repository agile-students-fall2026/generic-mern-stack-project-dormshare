import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pageTitle } from '../src/components/pageTitle.js'

test('public pages and account steps have distinct tab titles', () => {
  const cases = [
    ['/', 'DormShare | Borrow and share nearby'],
    ['/browse', 'Browse items | DormShare'],
    ['/browse/12', 'Item details | DormShare'],
    ['/users/member/reputation', 'Member reputation | DormShare'],
    ['/community-rules', 'Community rules | DormShare'],
    ['/login', 'Sign in | DormShare'],
    ['/signup', 'Create an account | DormShare'],
    ['/forgot-password', 'Forgot password | DormShare'],
    ['/reset-password', 'Reset password | DormShare'],
    ['/verify-email', 'Verify email | DormShare'],
    ['/missing-page', 'Page not found | DormShare'],
    ['/browse/12/missing', 'Page not found | DormShare'],
  ]
  for (const [pathname, expected] of cases) assert.equal(pageTitle({ pathname }), expected)
})

test('private workflows have generic titles without record identifiers', () => {
  const cases = [
    ['/setup-profile', 'Set up profile'], ['/profile', 'Your profile'],
    ['/listings', 'Your listings'], ['/listings/new', 'List an item'],
    ['/owner-dashboard', 'Owner activity'], ['/renter-dashboard', 'Your activity'],
    ['/inbox', 'Messages'], ['/booking-requests', 'Rental requests'],
    ['/requests-board', 'Community requests'], ['/quick-borrow', 'Quick Borrow'],
    ['/report', 'Report a problem'], ['/notifications', 'Notifications'],
    ['/listings/123/request', 'Request a rental'], ['/bookings/123', 'Rental details'],
    ['/bookings/123/extension', 'Extend a rental'], ['/bookings/123/cancel', 'Cancel a rental'],
    ['/bookings/123/review', 'Leave a review'], ['/handoff/123', 'Pickup and return'],
    ['/report/submitted/123', 'Report submitted'],
  ]
  for (const [pathname, label] of cases) assert.equal(pageTitle({ pathname }), `${label} | DormShare`)
})

test('request query changes distinguish composing and reading a request', () => {
  assert.equal(pageTitle({ pathname: '/requests' }), 'Community requests | DormShare')
  assert.equal(pageTitle({ pathname: '/requests', search: '?new' }), 'Post a request | DormShare')
  assert.equal(pageTitle({ pathname: '/requests', search: '?request=123' }), 'Request details | DormShare')
  assert.equal(pageTitle({ pathname: '/requests', search: '?new&request=123' }), 'Post a request | DormShare')
})

test('route data and sensitive query values never enter titles', () => {
  const search = '?email=private%40example.test&code=12345678&token=secret&message=private'
  assert.equal(pageTitle({ pathname: '/reset-password', search }), 'Reset password | DormShare')
  assert.equal(pageTitle({ pathname: '/inbox', search: `${search}&conversation=123` }), 'Messages | DormShare')
  assert.equal(pageTitle({ pathname: '/users/private-name/reputation', search }), 'Member reputation | DormShare')
  assert.equal(pageTitle({ pathname: '/unknown-private-name', search }), 'Page not found | DormShare')
  assert.equal(pageTitle({ pathname: '/BROWSE/' }), 'Browse items | DormShare')
})
