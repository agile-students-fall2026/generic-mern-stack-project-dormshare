import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createTestApp } from '../../../back-end/test/helpers/app.js'
import { startTestServer } from '../../../back-end/test/helpers/server.js'
import { mockResponse } from '../fixtures.js'

// Real React and Express with disposable accounts. No database or external writes.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const data = mockResponse()
const reset = () => {
  Object.assign(data, mockResponse())
  for (const user of data.users) Object.assign(user, { kind: 'demo', authVersion: 0 })
}
reset()
const api = await startTestServer(createTestApp({ store: { load: async () => data }, demoLogin: true }))
let vite, browser
try {
  vite = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), configLoader: 'runner',
    server: { host: '127.0.0.1', port: 0, proxy: { '/api': api.baseUrl } } })
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) })
  const navigate = (page, path) => page.evaluate((path) => {
    history.pushState({}, '', path)
    dispatchEvent(new PopStateEvent('popstate'))
  }, path)
  for (const width of [1280, 390, 320]) {
    reset()
    const context = await browser.newContext({ viewport: { width, height: 850 } })
    const page = await context.newPage()
    const errors = []
    const writes = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/quick-borrow') writes.push(request.url())
    })
    await page.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())

    // A saved legacy creation link still requires sign-in and returns to the one form.
    await page.goto(`${origin}/quick-borrow?next=https://outside.invalid`)
    await page.waitForURL('**/login')
    assert.equal(data.itemRequests.length, 2)
    await page.getByLabel('Sample user', { exact: true }).selectOption('owner-1')
    await page.getByRole('button', { name: 'Sign in to demo', exact: true }).click()
    await page.waitForURL('**/requests?new')
    await page.getByRole('heading', { name: 'Post a request', exact: true }).waitFor()
    await page.locator('.ds-skip-link').focus()
    assert.equal(await page.locator('.ds-skip-link').evaluate((node) => node.getBoundingClientRect().left >= 0), true)
    await page.keyboard.press('Enter')
    assert.equal(await page.locator('#main-content').evaluate((node) => node === document.activeElement), true)
    await navigate(page, '/requests?new')
    assert.equal(await page.getByRole('link', { name: 'Requests', exact: true }).getAttribute('aria-current'), 'location')
    await page.getByRole('button', { name: 'Post request', exact: true }).click()
    await page.locator('#request-create-itemName-error').waitFor()
    assert.equal(await page.locator('#request-create-itemName').evaluate((node) => node === document.activeElement), true)
    await page.getByLabel('What do you need?', { exact: true }).fill('Synthetic telescope')
    await page.getByLabel('Needed from', { exact: true }).fill('2099-05-01')
    await page.getByLabel('Needed until', { exact: true }).fill('2099-05-01')
    await page.getByLabel('Approximate area', { exact: true }).fill('Town library')
    await page.getByLabel('Total budget in dollars (optional)', { exact: true }).fill('0')
    await page.getByRole('button', { name: 'Post request', exact: true }).click()
    await page.locator('#request-create-neededUntil-error').waitFor()
    assert.equal(data.itemRequests.length, 2)
    await page.getByLabel('Needed until', { exact: true }).fill('2099-05-02')
    let failPost = true
    await page.route('**/api/item-requests', async (route) => {
      if (route.request().method() !== 'POST' || !failPost) return route.continue()
      failPost = false
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Synthetic temporary outage' }) })
    })
    await page.getByRole('button', { name: 'Post request', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'Synthetic temporary outage' }).waitFor()
    assert.equal(await page.getByLabel('What do you need?', { exact: true }).inputValue(), 'Synthetic telescope')
    if (width === 320) await page.setViewportSize({ width, height: 203 })
    await page.getByRole('button', { name: 'Post request', exact: true }).click()
    await page.getByRole('heading', { name: 'Synthetic telescope', exact: true }).waitFor()
    await page.getByRole('status').filter({ hasText: 'Your request is posted.' }).waitFor()
    await page.waitForFunction(() => document.activeElement?.tagName === 'H1')
    assert.equal(await page.getByRole('heading', { name: 'Synthetic telescope', exact: true }).evaluate((node) => {
      const bounds = node.getBoundingClientRect()
      return node === document.activeElement && bounds.top >= 0 && bounds.bottom <= innerHeight
    }), true)
    if (width === 320) await page.setViewportSize({ width, height: 850 })
    assert.equal(data.itemRequests.length, 3)
    assert.equal(data.quickBorrowRequests.length, 1)
    assert.equal(data.itemRequests.at(-1).targetPrice, 0)
    await page.getByRole('button', { name: 'Close request', exact: true }).click()
    await page.getByText('This request is closed.', { exact: true }).waitFor()
    assert.equal(data.itemRequests.at(-1).status, 'closed')

    await navigate(page, '/requests-board')
    await page.locator('#quick-1').waitFor()
    assert.equal(await page.getByRole('link', { name: 'Post a request', exact: true }).count(), 1)
    assert.equal(await page.locator('main a[href="/quick-borrow"]').count(), 0)
    assert.equal(await page.locator('.request-tabs button').count(), 3)
    await page.getByRole('button', { name: 'My requests', exact: true }).click()
    await page.getByRole('heading', { name: 'HDMI cable', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'My requests', exact: true }).evaluate((node) => node === document.activeElement), true)
    await page.getByRole('button', { name: 'Replies', exact: true }).click()
    await page.getByRole('heading', { name: 'No replies to show yet', exact: true }).waitFor()

    // Existing type filters and references remain readable and contactable.
    await navigate(page, '/requests-board?tab=quick')
    await page.locator('#quick-1').waitFor()
    assert.equal(await page.locator('.request-board-card').count(), 1)
    await navigate(page, '/requests-board?focus=quick-1')
    await page.locator('#quick-1').getByRole('button', { name: 'Message requester', exact: true }).click()
    await page.locator('.chat-send .ds-message-reference').getByRole('link', { name: 'USB-C phone charger', exact: true }).waitFor()
    await page.locator('.chat-send .ds-message-reference').getByRole('link').click()
    await page.locator('#quick-1').waitFor()
    assert.equal(new URL(page.url()).hash, '#quick-1')
    await page.waitForFunction(() => document.activeElement?.id === 'quick-1')
    await navigate(page, '/requests-board?focus=quick-999')
    await page.getByRole('heading', { name: 'This request is no longer available', exact: true }).waitFor()
    await page.getByRole('link', { name: 'Show all community requests', exact: true }).click()
    await page.locator('#quick-1').waitFor()

    let failBoard = true
    await page.route('**/api/requests-board?*', async (route) => {
      if (!failBoard) return route.continue()
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Synthetic board outage' }) })
    })
    await page.reload()
    await page.getByRole('alert').filter({ hasText: 'Synthetic board outage' }).waitFor()
    failBoard = false
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await page.locator('#quick-1').waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.deepEqual(writes, [])
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`PASS ${width}px: protected legacy redirect, one form, validation, retry, success, close, board tabs and legacy message references`)
  }
} finally {
  await browser?.close()
  await vite?.close()
  await api.close()
}
