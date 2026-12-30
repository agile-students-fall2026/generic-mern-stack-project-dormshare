// Real React and Express, with synthetic accounts and no external requests.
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
data.conversations.push({ id: 2, listingId: 1, participantIds: ['owner-1', 'student-2'], messages: [] })
data.rentals.push({ ...data.rentals.find((rental) => rental.listingId === 2), id: 999, status: 'requested', startDate: '2099-06-01', endDate: '2099-06-03' })
const app = createTestApp({ store: { load: async () => data }, demoLogin: true })
const server = await startTestServer(app)
let vite, browser
try {
  vite = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), server: { host: '127.0.0.1', port: 0, proxy: { '/api': server.baseUrl } } })
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await engines[engine].launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) })
  for (const width of [1280, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 720 } })
    const page = await context.newPage()
    page.setDefaultTimeout(7000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.goto(`${origin}/browse`)
    const token = await fixtureToken(app, 'owner-1')
    await page.evaluate((token) => localStorage.setItem('dormshare-session-token', token), token)
    await page.goto(`${origin}/inbox?conversation=1`)
    const input = page.getByLabel('Message', { exact: true })
    await input.waitFor()
    const navigate = async (path) => {
      await page.evaluate((path) => { history.pushState({}, '', path); dispatchEvent(new PopStateEvent('popstate')) }, path)
      if (path.includes('conversation=')) await input.waitFor()
    }
    await input.fill('Keep my first pickup draft')
    await navigate('/inbox?conversation=2')
    assert.equal(await input.inputValue(), '')
    await input.fill('A separate conversation draft')
    await navigate('/browse')
    await page.locator('.ds-listing-card').first().waitFor()
    await navigate('/inbox?conversation=1')
    assert.equal(await input.inputValue(), 'Keep my first pickup draft')
    await navigate('/inbox?conversation=2')
    assert.equal(await input.inputValue(), 'A separate conversation draft')
    await page.getByRole('button', { name: 'Discard draft', exact: true }).focus()
    await page.keyboard.press('Enter')
    assert.equal(await input.inputValue(), '')
    assert.equal(await input.evaluate((node) => document.activeElement === node), true, 'discard returns keyboard focus to the message field')

    // A send finishing after leaving and reopening must clear delivered text.
    for (const keepNewTyping of [false, true, 'same']) {
      await navigate('/inbox?conversation=1')
      const sentText = `Send during navigation ${width} ${keepNewTyping}`
      await input.fill(sentText)
      const started = Promise.withResolvers()
      const release = Promise.withResolvers()
      const finished = Promise.withResolvers()
      const holdSend = async (route) => {
        started.resolve()
        await release.promise
        await route.continue()
        finished.resolve()
      }
      await page.route('**/api/conversations/1/messages', holdSend)
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await started.promise
      await navigate('/inbox?conversation=2')
      await navigate('/inbox?conversation=1')
      assert.equal(await input.inputValue(), sentText)
      if (keepNewTyping) await input.fill('Newer unsent details')
      if (keepNewTyping === 'same') await input.fill(sentText)
      release.resolve()
      await finished.promise
      await page.getByText(sentText, { exact: true }).waitFor()
      await page.waitForFunction((expected) => document.querySelector('#chat-message')?.value === expected, keepNewTyping === 'same' ? sentText : keepNewTyping ? 'Newer unsent details' : '')
      await page.unroute('**/api/conversations/1/messages', holdSend)
    }

    await navigate('/profile')
    await page.getByRole('button', { name: 'Sign out', exact: true }).last().click()
    const otherToken = await fixtureToken(app, 'student-2')
    await page.evaluate((token) => {
      localStorage.setItem('dormshare-session-token', token)
      dispatchEvent(new StorageEvent('storage', { key: 'dormshare-session-token', newValue: token }))
    }, otherToken)
    await navigate('/inbox?conversation=1')
    assert.equal(await input.inputValue(), '', 'another account cannot see the previous draft')
    let failRequest = true
    await page.route('**/api/bookings/999', (route) => failRequest
      ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Temporary fixture error' }) })
      : route.continue())
    await navigate('/inbox?conversation=1&request=999')
    await page.getByRole('button', { name: 'Retry request', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Make / counter offer', exact: true }).isDisabled(), true)
    failRequest = false
    await page.getByRole('button', { name: 'Retry request', exact: true }).click()
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some((node) => node.textContent === 'Make / counter offer' && !node.disabled))
    await input.fill('A draft cleared by reloading')
    await page.reload()
    await input.waitFor()
    assert.equal(await input.inputValue(), '', 'private draft text is not persisted in browser storage')
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`PASS: ${engine} ${width}px chat draft navigation, discard, delayed send, newer text, account isolation and reload`)
  }
} finally {
  await browser?.close()
  await vite?.close()
  await server.close()
}
