// Disposable local accounts only. No database, provider calls or external messages.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createTestApp } from '../../../back-end/test/helpers/app.js'
import { startTestServer } from '../../../back-end/test/helpers/server.js'
import { mockResponse } from '../fixtures.js'

const engines = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const engineName = process.env.DESKTOP_BROWSER || 'chromium'
const data = mockResponse()
for (const user of data.users) Object.assign(user, { kind: 'demo', authVersion: 0 })
data.listings[0].unavailableDates = [{ startDate: '2099-02-01', endDate: '2099-02-05' }]
const app = createTestApp({ store: { load: async () => data }, demoLogin: true })
const server = await startTestServer(app)
let vite
let browser
const errors = []
const escapedRequests = []

try {
  vite = await createServer({ root: process.env.FRONTEND_ROOT || fileURLToPath(new URL('../../', import.meta.url)), server: { host: '127.0.0.1', port: 0, proxy: { '/api': server.baseUrl } } })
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
    const pickup = page.getByLabel('Pickup date', { exact: true })
    const returnDate = page.getByLabel('Return date', { exact: true })
    const browse = '/browse?search=lamp&sort=price-asc'
    await page.goto(`${origin}${browse}`)
    await page.getByRole('link', { name: 'Desk lamp', exact: true }).click()
    await pickup.fill('2099-01-10')
    await returnDate.fill('2099-01-12')
    await page.getByText('Check calendar availability', { exact: true }).click()
    const month = page.locator('.ds-availability-month strong')
    assert.equal(await month.innerText(), 'January 2099')
    assert.equal(await page.locator('.ds-availability-grid [aria-pressed="true"]').count(), 2)
    await page.getByRole('button', { name: 'Next month', exact: true }).click()
    assert.equal(await month.innerText(), 'February 2099', 'manual navigation stays available')
    await returnDate.fill('2099-03-12')
    await page.getByText('March 2099', { exact: true }).waitFor()
    assert.equal(await month.innerText(), 'March 2099', 'typed return moves the calendar')
    await returnDate.fill('2099-01-12')
    await page.getByText('January 2099', { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => {
      const params = new URLSearchParams(window.location.search)
      return {
        visibleStart: document.querySelector('#rental-start').value,
        visibleEnd: document.querySelector('#rental-end').value,
        urlStart: params.get('start'),
        urlEnd: params.get('end'),
      }
    }), { visibleStart: '2099-01-10', visibleEnd: '2099-01-12', urlStart: '2099-01-10', urlEnd: '2099-01-12' }, 'visible dates are in the URL before reload')
    const itemUrl = page.url()
    await page.reload()
    assert.equal(await pickup.inputValue(), '2099-01-10')
    assert.equal(await returnDate.inputValue(), '2099-01-12')
    assert.equal(await page.getByRole('link', { name: 'Back to browse', exact: true }).getAttribute('href'), browse)
    await page.locator('.ds-owner-rating').click()
    await page.getByRole('link', { name: 'Back to item', exact: true }).waitFor()
    await page.reload()
    await page.getByRole('link', { name: 'Back to item', exact: true }).click()
    assert.equal(page.url(), itemUrl)
    assert.equal(await pickup.inputValue(), '2099-01-10')
    assert.equal(await returnDate.inputValue(), '2099-01-12')
    assert.equal(await page.getByRole('link', { name: 'Back to browse', exact: true }).getAttribute('href'), browse)

    await pickup.fill('2099-02-01')
    await returnDate.fill('2099-02-03')
    await page.getByRole('alert').filter({ hasText: 'Those dates are unavailable' }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Sign in to request rental', exact: true }).isDisabled(), true)
    await page.locator('.ds-rental-form').evaluate((form) => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    assert.equal(new URL(page.url()).pathname, '/browse/1', 'submit handler also rejects blocked guest dates')
    await pickup.fill('2099-01-10')
    await returnDate.fill('2099-01-12')
    await page.getByRole('link', { name: 'Sign in to save', exact: true }).click()
    const destination = new URL(itemUrl).pathname + new URL(itemUrl).search
    assert.equal(await page.evaluate(() => history.state.usr.from), destination)
    await page.getByRole('link', { name: 'Create account', exact: true }).click()
    const email = `guest.intent.${width}@example.test`
    const password = 'Synthetic guest intent password'
    await page.getByLabel('Full name', { exact: true }).fill('Synthetic guest')
    await page.getByLabel('Email', { exact: true }).fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Create account', exact: true }).click()
    await page.getByLabel('Verification code', { exact: true }).waitFor()
    const delivery = app.locals.verificationMessages.find((message) => message.to === email)
    assert.ok(delivery)
    await page.getByLabel('Verification code', { exact: true }).fill(delivery.code)
    await page.getByRole('button', { name: 'Verify email', exact: true }).click()
    await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.getByLabel('Display name', { exact: true }).fill('Synthetic guest')
    await page.getByLabel('Neighborhood or pickup area', { exact: true }).fill('Community center')
    await page.getByRole('button', { name: 'Save profile', exact: true }).click()
    await pickup.waitFor()
    assert.equal(page.url(), itemUrl)
    assert.equal(await pickup.inputValue(), '2099-01-10')
    assert.equal(await returnDate.inputValue(), '2099-01-12')
    assert.equal(await page.getByRole('link', { name: 'Back to browse', exact: true }).getAttribute('href'), browse)
    assert.equal(await page.title(), 'Item details | DormShare')
    await context.close()

    // A fresh guest session proves the Message gate uses the same dated return URL.
    const messageContext = await browser.newContext({ viewport: { width, height: 720 } })
    await messageContext.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      escapedRequests.push(route.request().url())
      return route.abort()
    })
    const messagePage = await messageContext.newPage()
    messagePage.on('pageerror', (error) => errors.push(error.message))
    messagePage.setDefaultTimeout(7000)
    await messagePage.goto(itemUrl)
    await messagePage.getByRole('link', { name: 'Sign in to message', exact: true }).click()
    assert.equal(await messagePage.evaluate(() => history.state.usr.from), destination)
    await messagePage.getByLabel('Email', { exact: true }).fill(email)
    await messagePage.getByLabel('Password', { exact: true }).fill(password)
    await messagePage.getByRole('button', { name: 'Sign in', exact: true }).click()
    await messagePage.getByLabel('Pickup date', { exact: true }).waitFor()
    assert.equal(await messagePage.getByLabel('Pickup date', { exact: true }).inputValue(), '2099-01-10')
    assert.equal(await messagePage.getByLabel('Return date', { exact: true }).inputValue(), '2099-01-12')
    assert.equal(messagePage.url(), itemUrl)
    await messageContext.close()
    console.log(`${engineName} ${width}px: date drafts, filtered reputation return, blocked guest dates, calendar edits and account detours passed`)
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(escapedRequests, [])
} finally {
  await browser?.close()
  await vite?.close()
  await server.close()
}
