// Local synthetic accounts only. No database, email or external requests.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createTestApp, fixtureToken } from '../../../back-end/test/helpers/app.js'
import { startTestServer } from '../../../back-end/test/helpers/server.js'
import { mockResponse } from '../fixtures.js'

const engines = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const engineName = process.env.DESKTOP_BROWSER || 'chromium'
assert.ok(['chromium', 'firefox', 'webkit'].includes(engineName), 'Choose chromium, firefox or webkit with DESKTOP_BROWSER')
const data = mockResponse()
for (const user of data.users) Object.assign(user, { kind: 'demo', authVersion: 0 })
const app = createTestApp({ store: { load: async () => data }, demoLogin: true })
const server = await startTestServer(app)
const root = process.env.FRONTEND_ROOT || fileURLToPath(new URL('../../', import.meta.url))
let vite
let browser
const errors = []
const escapedRequests = []

try {
  vite = await createServer({ root, server: { host: '127.0.0.1', port: 0, proxy: { '/api': server.baseUrl } } })
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await engines[engineName].launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) })

  for (const width of [1280, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 720 } })
    await context.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      escapedRequests.push(route.request().url())
      return route.abort()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(7000)
    page.on('pageerror', (error) => errors.push(error.message))
    const titleIs = async (expected) => page.waitForFunction((title) => document.title === title, expected)

    await page.goto(origin)
    await titleIs('DormShare | Borrow and share nearby')
    await page.getByRole('link', { name: 'Browse items', exact: true }).click()
    await titleIs('Browse items | DormShare')
    await page.getByRole('link', { name: 'Desk lamp', exact: true }).click()
    await titleIs('Item details | DormShare')

    await page.getByText('Check calendar availability', { exact: true }).click()
    await page.getByRole('button', { name: 'Next month', exact: true }).click()
    const pickup = page.locator('.ds-availability-grid button:not(:disabled)').first()
    const pickupDate = (await pickup.getAttribute('aria-label')).slice(0, 10)
    await pickup.focus()
    await page.keyboard.press('Enter')
    const returnMode = page.getByRole('button', { name: 'Choose return', exact: true })
    assert.equal(await returnMode.evaluate((node) => node === document.activeElement), true, `${width}px pickup moves focus to return mode`)
    assert.equal(await returnMode.getAttribute('aria-pressed'), 'true')
    assert.equal(await page.getByLabel('Pickup date', { exact: true }).inputValue(), pickupDate)
    await page.keyboard.press('Tab')
    assert.equal(await page.getByRole('button', { name: 'Previous month', exact: true }).evaluate((node) => node === document.activeElement), true)
    const returnDate = page.locator('.ds-availability-grid button:not(:disabled)').first()
    const expectedReturn = (await returnDate.getAttribute('aria-label')).slice(0, 10)
    await returnDate.focus()
    await page.keyboard.press('Enter')
    assert.equal(await returnDate.evaluate((node) => node === document.activeElement), true, `${width}px return selection keeps focus`)
    assert.equal(await page.getByLabel('Return date', { exact: true }).inputValue(), expectedReturn)

    await page.goto(`${origin}/unknown-page?email=private%40example.test`)
    await titleIs('Page not found | DormShare')
    await page.getByRole('link', { name: 'Browse items', exact: true }).click()
    await titleIs('Browse items | DormShare')

    const emptyCatalog = (route) => new URL(route.request().url()).pathname === '/api/listings'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
      : route.continue()
    await page.route('**/api/listings**', emptyCatalog)
    await page.goto(`${origin}/browse`)
    await page.getByRole('heading', { name: 'No items available yet', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Show all items', exact: true }).count(), 0)
    await page.getByRole('link', { name: 'List an item', exact: true }).click()
    await titleIs('Sign in | DormShare')
    assert.equal(await page.evaluate(() => history.state.usr.from), '/listings/new', 'empty marketplace action retains its protected destination')
    await page.goto(`${origin}/browse?search=unmatched`)
    await page.getByRole('heading', { name: 'No items found', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Show all items', exact: true }).click()
    await page.getByRole('heading', { name: 'No items available yet', exact: true }).waitFor()
    assert.equal(new URL(page.url()).search, '')
    await page.unroute('**/api/listings**', emptyCatalog)

    const destination = '/listings/1/request?start=2099-01-01&end=2099-01-03'
    await page.goto(`${origin}${destination}`)
    await titleIs('Sign in | DormShare')
    const email = page.getByLabel('Email', { exact: true })
    const password = page.getByLabel('Password', { exact: true })
    await email.fill('member@localhost')
    await password.fill('Keep this password')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'Please enter a valid email address.' }).waitFor()
    assert.equal(await email.getAttribute('aria-invalid'), 'true')
    assert.equal(await email.evaluate((node) => node === document.activeElement), true)

    await page.route('**/api/auth/login', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Sign in is temporarily unavailable. Please try again.' }) }))
    await email.fill('member@example.test')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'Sign in is temporarily unavailable.' }).waitFor()
    assert.equal(await email.getAttribute('aria-invalid'), null, `${width}px request errors do not invalidate email`)
    assert.equal(await email.getAttribute('aria-describedby'), null)
    assert.equal(await email.inputValue(), 'member@example.test')
    assert.equal(await password.inputValue(), 'Keep this password')
    await password.fill('Try another password')
    assert.equal(await page.getByRole('alert').count(), 0)
    await page.getByRole('link', { name: 'Forgot password?', exact: true }).click()
    await titleIs('Forgot password | DormShare')
    assert.equal(await page.evaluate(() => history.state.usr.from), destination)

    const token = await fixtureToken(app, 'owner-1')
    await page.evaluate((value) => localStorage.setItem('dormshare-session-token', value), token)
    await page.goto(`${origin}/requests?new`)
    await page.getByRole('heading', { name: 'Post a request', exact: true }).waitFor()
    await titleIs('Post a request | DormShare')
    await page.getByRole('link', { name: 'All requests', exact: true }).click()
    await titleIs('Community requests | DormShare')
    await page.goto(`${origin}/requests?request=1`)
    await titleIs('Request details | DormShare')
    await page.reload()
    await titleIs('Request details | DormShare')

    console.log(`${engineName} ${width}px: route titles, calendar keyboard focus and sign-in errors passed`)
    await context.close()
  }
  assert.deepEqual(errors, [], 'No browser errors')
  assert.deepEqual(escapedRequests, [], 'No requests leave local fixtures')
} finally {
  await browser?.close()
  await vite?.close()
  await server.close()
}
