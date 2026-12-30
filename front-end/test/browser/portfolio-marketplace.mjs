import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createTestApp } from '../../../back-end/test/helpers/app.js'
import { startTestServer } from '../../../back-end/test/helpers/server.js'
import { mockResponse } from '../fixtures.js'

// All accounts and messages stay in a disposable local fixture server.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const data = mockResponse()
for (const user of data.users) Object.assign(user, { kind: 'demo', authVersion: 0 })
data.users[0].name = 'Alex Morgan'
data.users[1].name = 'Jamie Chen'
data.listings[1].description = 'Compact projector for movie nights and presentations.'
let recoveryNow = Date.now()
const recoveryMessages = []
const app = createTestApp({ store: { load: async () => data }, demoLogin: true, recovery: {
  now: () => recoveryNow,
  deliver: async (message) => { recoveryMessages.push(message) },
} })
const server = await startTestServer(app)
const root = process.env.FRONTEND_ROOT || fileURLToPath(new URL('../../', import.meta.url))
let vite
let browser
const screenshotDir = process.env.SCREENSHOT_DIR
if (screenshotDir) await mkdir(screenshotDir, { recursive: true })
let checks = 0

try {
  vite = await createServer({ root, server: { host: '127.0.0.1', port: 0, proxy: { '/api': server.baseUrl } } })
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) })

  for (const width of [1280, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const page = await context.newPage()
    const errors = []
    const requests = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (request) => { if (request.url().includes('/api/')) requests.push({ path: new URL(request.url()).pathname, method: request.method() }) })
    await page.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const visit = async (path) => { await page.goto(`${origin}${path}`); await page.locator('main h1').waitFor() }
    const noOverflow = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${width}px overflow at ${page.url()}`)
    const capture = async (name) => { if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/${name}.png`, fullPage: true }) }

    await visit('/')
    await page.getByRole('link', { name: 'Browse items', exact: true }).waitFor()
    await noOverflow()
    if (width === 1280) await capture('welcome-desktop')
    await visit('/browse?search=project&category=Study%20supplies')
    await page.getByRole('link', { name: 'Projector', exact: true }).waitFor()
    assert.equal(await page.locator('.ds-listing-card').count(), 1)
    await page.reload()
    await page.getByRole('link', { name: 'Projector', exact: true }).waitFor()
    assert.equal(await page.getByRole('searchbox', { name: 'Search items' }).inputValue(), 'project')
    assert.equal(await page.getByRole('combobox', { name: 'Category' }).inputValue(), 'Study supplies')
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await page.getByText('2 items found', { exact: true }).waitFor()
    await noOverflow()
    if (width === 1280 || width === 390) await capture(`marketplace-${width === 1280 ? 'desktop' : 'mobile'}`)
    await page.getByRole('searchbox', { name: 'Search items' }).fill('does not exist')
    await page.getByRole('heading', { name: 'No items found' }).waitFor()
    await page.getByRole('button', { name: 'Show all items' }).click()
    await page.getByRole('searchbox', { name: 'Search items' }).fill('project')
    await page.getByText('1 item found', { exact: true }).waitFor()
    await page.getByRole('link', { name: 'Projector', exact: true }).click()
    await page.getByRole('link', { name: 'Back to browse', exact: true }).click()
    assert.equal(await page.getByRole('searchbox', { name: 'Search items' }).inputValue(), 'project')
    await page.getByRole('link', { name: 'Projector', exact: true }).click()
    await page.getByRole('heading', { name: 'Projector', exact: true }).waitFor()
    await page.reload()
    await page.getByRole('heading', { name: 'Projector', exact: true }).waitFor()
    await page.getByText('Listed by', { exact: false }).waitFor()
    await noOverflow()
    if (width === 1280) await capture('listing-desktop')

    for (const [label, destination] of [
      ['Sign in to save', '/browse/2'],
      ['Sign in to message', '/browse/2'],
      ['Sign in to report this listing', '/report?listingId=2'],
    ]) {
      const expectedDestination = label === 'Sign in to report this listing' ? destination : new URL(page.url()).pathname + new URL(page.url()).search
      await page.getByRole('link', { name: label, exact: true }).click()
      await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
      assert.equal(await page.evaluate(() => history.state.usr.from), expectedDestination)
      await visit('/browse/2')
    }
    await page.getByLabel('Pickup date', { exact: true }).fill('2030-03-01')
    await page.getByLabel('Return date', { exact: true }).fill('2030-03-03')
    await page.getByRole('button', { name: 'Sign in to request rental' }).click()
    await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
    const destination = '/listings/2/request?start=2030-03-01&end=2030-03-03'
    assert.equal(await page.evaluate(() => history.state.usr.from), destination)

    if (width === 1280) {
      await page.getByRole('link', { name: 'Create account', exact: true }).click()
      await page.getByLabel('Full name', { exact: true }).fill('Portfolio visitor')
      await page.getByLabel('Email', { exact: true }).fill('not-an-email')
      await page.getByLabel('Password', { exact: true }).fill('Synthetic portfolio password 2026')
      const before = requests.filter(({ path }) => path === '/api/auth/signup').length
      await page.getByRole('button', { name: 'Create account', exact: true }).click()
      assert.equal(requests.filter(({ path }) => path === '/api/auth/signup').length, before)
      await page.getByLabel('Email', { exact: true }).fill('portfolio.visitor@example.com')
      await page.getByRole('button', { name: 'Create account', exact: true }).click()
      await page.getByRole('heading', { name: 'Verify your email' }).waitFor()
      await page.reload()
      await page.getByLabel('Verification code', { exact: true }).waitFor()
      const delivery = app.locals.verificationMessages.find((message) => message.to === 'portfolio.visitor@example.com')
      assert.ok(delivery)
      await page.getByLabel('Verification code', { exact: true }).fill(delivery.code)
      await page.getByRole('button', { name: 'Verify email', exact: true }).click()
      await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
      assert.equal(await page.evaluate(() => history.state.usr.from), destination)
      await page.getByLabel('Email', { exact: true }).fill('portfolio.visitor@example.com')
      await page.getByLabel('Password', { exact: true }).fill('Synthetic portfolio password 2026')
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
      await page.getByRole('heading', { name: 'Set up your profile' }).waitFor()
      await page.getByLabel('Display name', { exact: true }).fill('Portfolio visitor')
      await page.getByLabel('Neighborhood or pickup area', { exact: true }).fill('Community center')
      await page.getByRole('button', { name: 'Save profile' }).click()
      await page.getByRole('heading', { name: 'Request rental', exact: true }).waitFor()
      assert.equal(new URL(page.url()).pathname + new URL(page.url()).search, destination)
      assert.equal(await page.locator('#booking-start-date').inputValue(), '2030-03-01')
      await page.getByRole('button', { name: 'Sign out', exact: true }).click()

      // Follow both retry links through the real local recovery API, then prove that
      // resetting and signing in returns to the original dated rental destination.
      const recoveryDestination = `${destination}#rental`
      await visit(recoveryDestination)
      await page.getByRole('link', { name: 'Forgot password?', exact: true }).click()
      const requestNewResetCode = async () => {
        await page.getByRole('heading', { name: 'Forgot your password?' }).waitFor()
        assert.equal(await page.evaluate(() => history.state.usr.from), recoveryDestination)
        await page.getByLabel('Email', { exact: true }).fill('portfolio.visitor@example.com')
        await page.getByRole('button', { name: 'Send reset code', exact: true }).click()
        await page.getByRole('link', { name: 'Enter reset code', exact: true }).waitFor()
        await app.locals.recovery.idle()
        const code = recoveryMessages.at(-1)?.code
        assert.match(code, /^\d{8}$/)
        await page.getByRole('link', { name: 'Enter reset code', exact: true }).click()
        await page.getByRole('heading', { name: 'Reset your password' }).waitFor()
        assert.equal(await page.evaluate(() => history.state.usr.from), recoveryDestination)
        return code
      }
      await requestNewResetCode()
      await page.getByRole('link', { name: 'Request a new code', exact: true }).click()
      recoveryNow += 61000
      const secondCode = await requestNewResetCode()
      await page.getByLabel('Reset code', { exact: true }).fill(secondCode)
      await page.getByRole('button', { name: 'Verify code', exact: true }).click()
      await page.getByLabel('New password', { exact: true }).waitFor()
      recoveryNow += 6 * 60000
      await page.getByLabel('New password', { exact: true }).fill('Expired synthetic replacement password')
      await page.getByLabel('Confirm new password', { exact: true }).fill('Expired synthetic replacement password')
      await page.getByRole('button', { name: 'Update password', exact: true }).click()
      await page.getByRole('heading', { name: 'Password reset expired' }).waitFor()
      await page.getByRole('link', { name: 'Request a new code', exact: true }).click()
      const finalCode = await requestNewResetCode()
      await page.getByLabel('Reset code', { exact: true }).fill(finalCode)
      await page.getByRole('button', { name: 'Verify code', exact: true }).click()
      await page.getByLabel('New password', { exact: true }).fill('Synthetic replacement portfolio password')
      await page.getByLabel('Confirm new password', { exact: true }).fill('Synthetic replacement portfolio password')
      await page.getByRole('button', { name: 'Update password', exact: true }).click()
      await page.getByRole('heading', { name: 'Password reset complete' }).waitFor()
      await page.getByRole('main').getByRole('link', { name: 'Sign in', exact: true }).click()
      await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
      assert.equal(await page.evaluate(() => history.state.usr.from), recoveryDestination)
      await page.getByLabel('Email', { exact: true }).fill('portfolio.visitor@example.com')
      await page.getByLabel('Password', { exact: true }).fill('Synthetic replacement portfolio password')
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
      await page.getByRole('heading', { name: 'Request rental', exact: true }).waitFor()
      assert.equal(new URL(page.url()).pathname + new URL(page.url()).search + new URL(page.url()).hash, recoveryDestination)
      await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    }

    for (const path of ['/listings/new', '/inbox', '/report?listingId=2', '/bookings/113/review', '/quick-borrow', '/requests-board', '/requests', '/renter-dashboard', '/owner-dashboard', '/notifications']) {
      await visit(path)
      await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
      assert.equal(await page.evaluate(() => history.state.usr.from), path)
    }
    await visit('/users/owner-1/reputation')
    await page.getByRole('button', { name: "View member's listings" }).click()
    await page.getByRole('link', { name: 'Desk lamp', exact: true }).waitFor()
    await page.route('**/api/listings', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable fixture' } }), { times: 1 })
    await visit('/browse')
    await page.getByRole('alert').filter({ hasText: 'Could not load listings' }).waitFor()
    await page.getByRole('button', { name: 'Try again', exact: true }).click()
    await page.getByRole('link', { name: 'Projector', exact: true }).waitFor()
    await visit('/browse/9999')
    await page.getByRole('heading', { name: 'Item unavailable' }).waitFor()
    await visit('/missing-page')
    await page.getByRole('heading', { name: 'Page not found' }).waitFor()
    await page.evaluate(() => localStorage.setItem('dormshare-session-token', 'temporary-unreachable-session'))
    await page.route('**/api/users/me', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable fixture' } }))
    await visit('/browse')
    await page.getByRole('link', { name: 'Projector', exact: true }).waitFor()
    await visit('/browse/2')
    await page.getByRole('heading', { name: 'Projector', exact: true }).waitFor()
    assert.deepEqual(errors, [])
    const guestWrites = requests.filter(({ path, method }) => method !== 'GET' && !path.startsWith('/api/auth/') && path !== '/api/users/me')
    assert.deepEqual(guestWrites, [])
    if (width !== 1280) assert.equal(requests.some(({ path }) => path === '/api/mock-data'), false)
    checks += 1
    await context.close()
  }
  console.log(`Passed guest navigation, filters, action gates, reputation, errors and overflow at ${checks} widths. Passed non-NYU signup, verification reload, sign-in, setup, recovery retries after expiry, password reset and rental return navigation using local fixtures.`)
} finally {
  await browser?.close()
  await vite?.close()
  await server.close()
}
