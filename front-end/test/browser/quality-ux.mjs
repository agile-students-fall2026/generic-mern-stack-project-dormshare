// Local React workflow checks with synthetic data. No database or email service is used.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createTestApp, fixtureToken } from '../../../back-end/test/helpers/app.js'
import { mockResponse } from '../fixtures.js'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#57068c"/></svg>'

async function fixture(t, { width = 1280, registered = false } = {}) {
  const data = mockResponse()
  for (const user of data.users) Object.assign(user, { kind: 'demo', authVersion: 0 })
  data.users[0].name = 'Mira Chan'
  data.users[1].name = 'Ravi Singh'
  data.listings[1].description = 'Portable projector with an HDMI cable and carrying case.'
  data.listings[1].rentalTerms = 'Use indoors and return all cables in the case.'
  for (const [index, booking] of data.rentals.entries()) {
    booking.startDate = `2099-01-${String(index * 2 + 1).padStart(2, '0')}`
    booking.endDate = `2099-01-${String(index * 2 + 3).padStart(2, '0')}`
  }
  data.listings[0].image = 'https://photos.fixture.invalid/retained.webp'
  if (registered) Object.assign(data.users[0], { kind: 'registered', email: 'mira@example.test', emailVerified: true, displayName: 'Mira', campusArea: 'North neighborhood' })
  const uploadsDir = await mkdtemp(join(tmpdir(), 'dormshare-quality-ux-'))
  t.after(() => rm(uploadsDir, { recursive: true, force: true }))
  const app = createTestApp({ store: { load: async () => data }, demoLogin: true, uploadsDir })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
  t.after(async () => { await browser.close(); await new Promise((resolve) => server.close(resolve)) })
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  page.setDefaultTimeout(7000)
  const errors = []
  const escapedRequests = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const url = route.request().url()
    if (url.startsWith(origin)) return route.continue()
    if (url === data.listings[0].image || url === 'https://photos.fixture.invalid/retained.webp') return route.fulfill({ contentType: 'image/svg+xml', body: svg })
    escapedRequests.push(url)
    return route.abort()
  })
  t.after(() => { assert.deepEqual(errors, []); assert.deepEqual(escapedRequests, []) })
  async function go(path) {
    await page.evaluate((path) => { history.pushState({}, '', path); dispatchEvent(new PopStateEvent('popstate')) }, path)
  }
  async function signIn(id = 'owner-1') {
    await page.goto(`${origin}/login`)
    await page.getByLabel('Sample user', { exact: true }).selectOption(id)
    await page.getByRole('button', { name: 'Sign in to demo', exact: true }).click()
    await page.waitForURL('**/browse')
  }
  async function capture(name, viewport) {
    if (!process.env.SCREENSHOT_DIR) return
    await mkdir(process.env.SCREENSHOT_DIR, { recursive: true })
    const previousViewport = page.viewportSize()
    if (viewport) await page.setViewportSize(viewport)
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all([...document.images].map((image) => image.decode().catch(() => {})))
      window.scrollTo(0, 0)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, name), fullPage: !viewport, animations: 'disabled' })
    if (viewport) await page.setViewportSize(previousViewport)
  }
  async function noOverflow() {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false)
  }
  return { app, data, origin, context, page, go, signIn, noOverflow, capture }
}

test('owner can edit a retained photo, save a draft, preview, publish, pause and manage dates on mobile', async (t) => {
  const { page, go, signIn, noOverflow } = await fixture(t, { width: 320 })
  await signIn()
  await go('/listings')
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  const photo = page.getByRole('img', { name: 'Selected item' })
  await photo.waitFor()
  assert.equal(await photo.getAttribute('src'), 'https://photos.fixture.invalid/retained.webp')
  await page.getByRole('button', { name: 'Remove photo', exact: true }).click()
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page.getByRole('heading', { name: 'Published listing', exact: true }).waitFor()
  await page.getByRole('status').filter({ hasText: 'Changes saved. This listing is live.' }).waitFor()
  assert.equal(await page.getByRole('link', { name: 'View live listing', exact: true }).getAttribute('href'), '/browse/1')
  assert.equal(await page.locator('.ds-listing-preview').evaluate((node) => document.activeElement === node), true)
  await page.getByRole('button', { name: 'Close details', exact: true }).click()
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await page.getByRole('button', { name: 'Publish', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await page.getByText('Manage unavailable dates', { exact: true }).click()
  await page.getByLabel('Unavailable from', { exact: true }).fill('2099-05-01')
  await page.getByLabel('Available again', { exact: true }).fill('2099-05-03')
  await page.getByRole('button', { name: 'Block dates', exact: true }).click()
  await page.getByText('Availability saved.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Remove unavailable dates 2099-05-01 to 2099-05-03' }).click()
  await page.getByText('No dates blocked by you.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Add listing', exact: true }).click()
  await page.getByLabel('Item name', { exact: true }).fill('Folding garden chair')
  await page.getByLabel('Category', { exact: true }).selectOption({ index: 1 })
  await page.getByLabel('Description', { exact: true }).fill('A clean, lightweight folding chair.')
  await page.getByLabel('Price per day', { exact: true }).fill('3.75')
  await page.getByLabel('Rental terms', { exact: true }).fill('Return dry and folded.')
  await page.getByRole('button', { name: 'Save and preview', exact: true }).click()
  await page.getByRole('heading', { name: 'Folding garden chair', exact: true }).first().waitFor()
  await page.getByRole('button', { name: 'Publish listing', exact: true }).click()
  const row = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Folding garden chair', exact: true }) })
  await row.getByRole('button', { name: 'Pause', exact: true }).waitFor()
  await noOverflow()
})

test('specific report failures stay specific, retry safely and submit text evidence', async (t) => {
  const { page, go, signIn, noOverflow } = await fixture(t, { width: 390 })
  await signIn()
  await go('/report?listingId=999999')
  await page.getByRole('heading', { name: 'Report details unavailable', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Submit report', exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await page.getByRole('heading', { name: 'Report details unavailable', exact: true }).waitFor()
  await go('/report?conversationId=1')
  await page.getByRole('heading', { name: 'Report a problem', exact: true }).waitFor()
  await page.getByLabel('Reason', { exact: true }).selectOption('Other')
  await page.getByLabel('What happened?', { exact: true }).fill('Synthetic report with relevant message details and dates.')
  assert.equal(await page.locator('input[type="file"]').count(), 0)
  await page.getByRole('button', { name: 'Submit report', exact: true }).click()
  await page.getByRole('heading', { name: 'Report submitted', exact: true }).waitFor()
  await page.getByRole('link', { name: 'Back to conversation', exact: true }).click()
  await page.getByLabel('Message', { exact: true }).waitFor()
  await noOverflow()
})

test('borrower can request, withdraw, confirm pickup, ask for extension and review completion', async (t) => {
  const { page, go, signIn, capture } = await fixture(t)
  await signIn()
  await go('/listings/2/request?start=2099-06-01&end=2099-06-03')
  await page.getByRole('button', { name: 'Send request', exact: true }).click()
  await page.getByRole('heading', { name: 'Booking summary', exact: true }).waitFor()
  await capture('booking-summary-desktop.png')
  await page.getByRole('link', { name: 'Withdraw request', exact: true }).click()
  await page.getByRole('button', { name: 'Yes, withdraw request', exact: true }).click()
  await page.getByRole('heading', { name: 'Booking cancelled', exact: true }).waitFor()
  await go('/bookings/201')
  await page.getByRole('link', { name: 'Confirm pickup', exact: true }).click()
  await page.getByRole('button', { name: 'Confirm pickup', exact: true }).click()
  await page.getByText('Choose the item condition.', { exact: true }).waitFor()
  await page.getByLabel('Condition of the item you received', { exact: true }).selectOption({ index: 1 })
  await page.getByLabel('I received all included accessories', { exact: true }).check()
  await page.getByRole('button', { name: 'Confirm pickup', exact: true }).click()
  await page.getByText(/Rental in progress/).waitFor()
  await go('/bookings/201/extension')
  await page.getByLabel('New return date', { exact: true }).fill('2099-02-01')
  await page.getByRole('button', { name: 'Send extension request', exact: true }).click()
  await page.getByText(/Waiting for Ravi Singh to respond/).waitFor()
  await go('/bookings/113')
  await page.getByRole('link', { name: 'Write review', exact: true }).click()
  for (const name of ['Communication', 'Item condition / care', 'Overall experience']) {
    await page.getByRole('group', { name, exact: true }).getByRole('radio', { name: '5', exact: true }).check()
  }
  await page.getByLabel('Written review (optional)', { exact: true }).fill('Synthetic browser review. Clear communication and easy pickup.')
  await page.getByRole('button', { name: 'Submit review', exact: true }).click()
  await page.waitForURL('**/users/student-2/reputation')
  await page.getByText('Synthetic browser review. Clear communication and easy pickup.', { exact: true }).waitFor()
})

test('chat keeps offer values after errors, blocks dismissal while sending and restores focus', async (t) => {
  const { page, go, signIn, capture } = await fixture(t, { width: 390 })
  await signIn()
  await go('/inbox?conversation=1')
  await page.getByLabel('Message', { exact: true }).fill('Can I collect it at the community center on July 1?')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await page.getByText('Can I collect it at the community center on July 1?', { exact: true }).waitFor()
  const opener = page.getByRole('button', { name: 'Make / counter offer', exact: true })
  await opener.click()
  await page.getByLabel('Total amount ($)', { exact: true }).fill('21.50')
  await page.getByLabel('Start date', { exact: true }).fill('2099-07-01')
  await page.getByLabel('Return date', { exact: true }).fill('2099-07-03')
  let release
  const gate = new Promise((resolve) => { release = resolve })
  await page.route('**/api/conversations/1/offers', async (route) => {
    await gate
    return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Fixture conflict. Choose other dates.' }) })
  })
  await page.getByRole('button', { name: 'Send offer', exact: true }).click()
  await page.keyboard.press('Escape')
  assert.equal(await page.getByRole('dialog').isVisible(), true)
  assert.equal(await page.getByRole('button', { name: 'Cancel', exact: true }).isDisabled(), true)
  release()
  await page.getByRole('alert').filter({ hasText: 'Fixture conflict' }).waitFor()
  assert.equal(await page.getByLabel('Total amount ($)', { exact: true }).inputValue(), '21.50')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(await opener.evaluate((node) => document.activeElement === node), true)
  await page.unroute('**/api/conversations/1/offers')
  await opener.click()
  await page.getByLabel('Total amount ($)', { exact: true }).fill('21.50')
  await page.getByLabel('Start date', { exact: true }).fill('2099-07-01')
  await page.getByLabel('Return date', { exact: true }).fill('2099-07-03')
  await page.getByRole('button', { name: 'Send offer', exact: true }).click()
  await page.getByRole('heading', { name: 'Rental offer · $21.5 total', exact: true }).waitFor()
  await capture('conversation-offer-mobile.png', { width: 390, height: 1200 })
  await capture('conversation-offer-desktop.png', { width: 1280, height: 1100 })
})

test('review status failures can retry and owner can complete a return', async (t) => {
  const { page, go, signIn, capture } = await fixture(t)
  await signIn()
  let failing = true
  await page.route('**/api/bookings/106/review', (route) => failing
    ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Fixture unavailable' }) })
    : route.continue())
  await go('/bookings/106')
  await page.getByRole('button', { name: 'Retry review status', exact: true }).waitFor()
  failing = false
  await page.getByRole('button', { name: 'Retry review status', exact: true }).click()
  await page.getByRole('link', { name: 'Write review', exact: true }).waitFor()
  await go('/handoff/104')
  await page.getByLabel('Condition of the item returned', { exact: true }).selectOption({ index: 1 })
  await page.getByLabel('All accessories were returned', { exact: true }).check()
  await page.getByRole('button', { name: 'Confirm return', exact: true }).click()
  await page.getByRole('heading', { name: 'Rental complete', exact: true }).waitFor()
  await page.getByRole('heading', { name: 'Return check', exact: true }).waitFor()
  await page.getByRole('link', { name: 'Write review', exact: true }).waitFor()
  await capture('handoff-complete-desktop.png')
})

test('profile edits return to profile, persist after reload and keep a useful back link', async (t) => {
  const { page, app, origin } = await fixture(t, { registered: true })
  const token = await fixtureToken(app, 'owner-1')
  await page.addInitScript((token) => localStorage.setItem('dormshare-session-token', token), token)
  await page.goto(`${origin}/profile`)
  await page.getByRole('link', { name: 'Edit profile', exact: true }).click()
  await page.getByRole('heading', { name: 'Edit your profile', exact: true }).waitFor()
  assert.equal(await page.getByRole('link', { name: 'Back', exact: true }).getAttribute('href'), '/profile')
  await page.getByLabel('Display name', { exact: true }).fill('Mira Chan')
  await page.getByLabel('Neighborhood or pickup area', { exact: true }).fill('Community center')
  await page.getByRole('button', { name: 'Save profile', exact: true }).click()
  await page.waitForURL('**/profile')
  await page.reload()
  await page.getByRole('heading', { name: 'Mira Chan', exact: true }).waitFor()
  await page.getByText('Community center', { exact: true }).waitFor()
})


test('photo failure preserves a saved draft and retries without creating a second listing', async (t) => {
  const { page, go, signIn, data } = await fixture(t)
  await signIn()
  await go('/listings/new')
  await page.getByLabel('Item name', { exact: true }).fill('Tripod with photo')
  await page.getByLabel('Category', { exact: true }).selectOption({ index: 1 })
  await page.getByLabel('Description', { exact: true }).fill('A steady adjustable tripod.')
  await page.getByLabel('Price per day', { exact: true }).fill('4.25')
  await page.getByLabel('Rental terms', { exact: true }).fill('Return in its bag.')
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'tripod.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') })
  let failing = true
  await page.route('**/api/listings/*/photo', (route) => failing
    ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Photo storage unavailable.' }) })
    : route.continue())
  await page.getByRole('button', { name: 'Save and preview', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'The listing was saved, but the photo was not' }).waitFor()
  assert.equal(data.listings.filter((listing) => listing.title === 'Tripod with photo').length, 1)
  assert.equal(await page.getByLabel('Item name', { exact: true }).inputValue(), 'Tripod with photo')
  failing = false
  await page.getByRole('button', { name: 'Save and preview', exact: true }).click()
  await page.getByRole('heading', { name: 'Listing preview', exact: true }).waitFor()
  assert.equal(data.listings.filter((listing) => listing.title === 'Tripod with photo').length, 1)
  assert.match(await page.locator('.ds-listing-preview img').getAttribute('src'), /^\/uploads\/listings\/[0-9a-f]{32}\.webp$/)
})

test('saved listings, owner booking decisions and notification read controls persist', async (t) => {
  const { page, go, signIn } = await fixture(t)
  await signIn()
  await go('/browse/2')
  await page.getByRole('button', { name: 'Save item: Projector', exact: true }).click()
  await go('/renter-dashboard#saved-items-heading')
  await page.getByRole('heading', { name: 'Saved listings', exact: true }).waitFor()
  const saved = page.locator('section[aria-labelledby="saved-items-heading"]').getByRole('article').filter({ has: page.getByRole('heading', { name: 'Projector', exact: true }) })
  await saved.waitFor()
  await page.reload()
  await saved.waitFor()
  await saved.getByRole('button', { name: 'Unsave Projector', exact: true }).click()
  await page.getByRole('heading', { name: 'No saved items yet', exact: true }).waitFor()
  await go('/bookings/101')
  await page.getByLabel('I confirm these booking terms', { exact: true }).check()
  await page.getByRole('button', { name: 'Confirm booking', exact: true }).click()
  await page.getByRole('link', { name: 'Cancel booking', exact: true }).waitFor()
  await go('/notifications')
  const row = page.locator('.notifications-item').first()
  await row.waitFor()
  await page.getByRole('button', { name: 'All (', exact: false }).waitFor()
  const unreadAction = row.getByRole('button', { name: /^Mark as read/ })
  if (await unreadAction.count()) await unreadAction.click()
  await row.getByRole('button', { name: /^Mark as unread/ }).click()
  await row.getByRole('button', { name: /^Mark as read/ }).waitFor()
  await page.getByRole('button', { name: 'Mark all as read', exact: true }).click()
  await page.getByRole('button', { name: 'Unread (0)', exact: true }).click()
  await page.getByRole('heading', { name: "You're all caught up!", exact: true }).waitFor()
  await page.reload()
  await page.getByRole('button', { name: 'Unread (0)', exact: true }).waitFor()
})
