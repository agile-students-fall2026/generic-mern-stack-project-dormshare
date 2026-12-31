// Real React and local synthetic reports only. No production or external requests.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createTestApp, fixtureToken } from '../../../back-end/test/helpers/app.js'
import { startTestServer } from '../../../back-end/test/helpers/server.js'
import { mockResponse } from '../fixtures.js'

const engines = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const engine = process.env.DESKTOP_BROWSER || 'chromium'
const data = mockResponse()
for (const user of data.users) Object.assign(user, { kind: 'demo', authVersion: 0 })
data.reports = [{ id: 'DS-101', reporterId: 'owner-1', reason: 'Other', description: 'Synthetic old report.', status: 'awaiting moderator review', createdAt: '2026-01-01T00:00:00Z' }]
const app = createTestApp({ store: { load: async () => data }, demoLogin: true })
const server = await startTestServer(app)
const notice = 'This portfolio app records reports but has no active moderation service. Do not expect a review or response.'
let vite, browser
const errors = []
const escapedRequests = []
try {
  vite = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), server: { host: '127.0.0.1', port: 0, proxy: { '/api': server.baseUrl } } })
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await engines[engine].launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) })
  for (const width of [1280, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 720 } })
    await context.addInitScript((token) => localStorage.setItem('dormshare-session-token', token), await fixtureToken(app, 'owner-1'))
    await context.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      escapedRequests.push(route.request().url())
      return route.abort()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(7000)
    page.on('pageerror', (error) => errors.push(error.message))
    let fail = true
    await page.route('**/api/reports/DS-101', (route) => fail ? route.fulfill({ status: 503, json: { error: 'Synthetic receipt outage.' } }) : route.continue())
    await page.goto(`${origin}/report/submitted/DS-101`)
    await page.getByRole('heading', { name: 'Could not load report', exact: true }).waitFor()
    fail = false
    await page.getByRole('button', { name: 'Try again', exact: true }).click()
    await page.getByRole('heading', { name: 'Report recorded', exact: true }).waitFor()
    await page.getByText(notice, { exact: true }).waitFor()
    assert.equal(await page.getByText('Awaiting moderator review', { exact: true }).count(), 0)
    assert.equal(data.reports[0].status, 'awaiting moderator review', 'Old stored statuses remain compatible')
    await page.reload()
    await page.getByRole('heading', { name: 'Report recorded', exact: true }).waitFor()
    await page.getByText(notice, { exact: true }).waitFor()
    await page.goto(`${origin}/community-rules`)
    await page.getByText(notice, { exact: true }).waitFor()
    await page.getByRole('link', { name: 'Report a problem', exact: true }).click()
    await page.getByText(notice, { exact: true }).waitFor()
    await page.getByLabel('Reason', { exact: true }).selectOption({ index: 1 })
    await page.getByLabel('What happened?', { exact: true }).fill('Synthetic local report for portfolio copy verification.')
    await page.getByRole('button', { name: 'Submit report', exact: true }).click()
    await page.getByRole('heading', { name: 'Report recorded', exact: true }).waitFor()
    await page.getByText(notice, { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await context.close()
    console.log(`${engine} ${width}px: old report, receipt retry/reload, rules, form expectations and submission passed`)
  }
  assert.deepEqual(errors, [], 'No browser errors')
  assert.deepEqual(escapedRequests, [], 'No requests leave local fixtures')
} finally {
  await browser?.close()
  await vite?.close()
  await server.close()
}
