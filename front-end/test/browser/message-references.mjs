import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createTestApp } from '../../../back-end/test/helpers/app.js'
import { startTestServer } from '../../../back-end/test/helpers/server.js'
import { mockResponse } from '../fixtures.js'

// Real React + Express with synthetic records; no Atlas, private env or email.
const { chromium } = process.env.REFERENCE_UI_ONLY ? {} : await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const root = fileURLToPath(new URL('../../', import.meta.url))
const data = mockResponse()
for (const user of data.users) Object.assign(user, { kind: 'demo', authVersion: 0 })
data.users[1].displayName = 'Chosen borrower'
const backend = await startTestServer(createTestApp({ store: { load: async () => data }, demoLogin: true }))
let vite, browser
try {
  vite = await createServer({ root, configLoader: 'runner', cacheDir: process.env.VITE_TEST_CACHE || '/tmp/dormshare-reference-vite-cache',
    server: { host: '127.0.0.1', port: 0, proxy: { '/api': backend.baseUrl } } })
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  if (process.env.REFERENCE_UI_ONLY) {
    console.log(`Synthetic reference test app: ${origin}`)
    await new Promise((resolve) => { process.once('SIGINT', resolve); process.once('SIGTERM', resolve) })
  } else {
    browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) })
    const navigate = (page, path) => page.evaluate((path) => {
      history.pushState({}, '', path)
      dispatchEvent(new PopStateEvent('popstate'))
    }, path)
    async function signIn(page, id) {
      await page.goto(`${origin}/login`)
      await page.getByLabel('Sample user', { exact: true }).selectOption(id)
      await page.getByRole('button', { name: 'Sign in to demo', exact: true }).click()
      await page.waitForURL('**/browse')
    }

    for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 700 }]) {
      Object.assign(data, mockResponse())
      for (const user of data.users) Object.assign(user, { kind: 'demo', authVersion: 0 })
      data.users[1].displayName = 'Chosen borrower'
      const context = await browser.newContext({ viewport })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      async function openQuick() {
        await navigate(page, '/requests-board')
        await page.locator('#quick-1').getByRole('button', { name: 'Message requester', exact: true }).click()
        await page.locator('.chat-send .ds-message-reference').waitFor()
        await page.getByRole('heading', { name: 'Chosen borrower', exact: true }).waitFor()
        return new URL(page.url()).searchParams.get('conversation')
      }
      await signIn(page, 'owner-1')
      const id = await openQuick()
      const direct = () => data.conversations.find((chat) => String(chat.id) === id)
      assert.equal(direct().listingId, null)
      assert.deepEqual(direct().messages, [])
      assert.equal(await page.getByRole('button', { name: 'Make an offer', exact: true }).isDisabled(), true)
      await page.getByLabel('Message', { exact: true }).fill('Text without a card')
      await page.getByRole('button', { name: 'Remove quick borrow request reference' }).focus()
      await page.keyboard.press('Enter')
      assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'Text without a card')
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await page.locator('.chat-bubble').filter({ hasText: 'Text without a card' }).waitFor()
      assert.equal(direct().messages.at(-1).reference, undefined)

      assert.equal(await openQuick(), id, 'reopening reuses the direct chat')
      assert.equal(direct().messages.length, 1, 'opening does not send a message')
      // Keep newer text and removal while an older submit is waiting, then fails.
      let release, submitted
      const held = new Promise((resolve) => { release = resolve })
      const started = new Promise((resolve) => { submitted = resolve })
      let failOnce = true
      await page.route('**/api/conversations/*/messages', async (route) => {
        if (!failOnce) return route.continue()
        failOnce = false
        submitted()
        await held
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Synthetic send failure' }) })
      })
      await page.getByLabel('Message', { exact: true }).fill('Original draft')
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await started
      await page.getByRole('button', { name: 'Remove quick borrow request reference' }).click()
      await page.getByLabel('Message', { exact: true }).fill('Newer draft')
      release()
      await page.getByRole('alert').filter({ hasText: 'Synthetic send failure' }).waitFor()
      assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'Newer draft')
      assert.equal(await page.locator('.chat-send .ds-message-reference').count(), 0)
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await page.locator('.chat-bubble').filter({ hasText: 'Newer draft' }).waitFor()
      assert.equal(direct().messages.at(-1).reference, undefined)

      await openQuick()
      await page.getByLabel('Message', { exact: true }).fill('Sent with context')
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await page.locator('.chat-messages .ds-message-reference').waitFor()
      assert.equal(await page.locator('.chat-messages .ds-message-reference button').count(), 0)
      await page.reload()
      await page.locator('.chat-messages .ds-message-reference').waitFor()
      assert.equal(await page.locator('.chat-send .ds-message-reference').count(), 0)
      assert.equal(direct().messages.length, 3)

      // A different source isolates the old draft, selects the listing chat and card.
      await openQuick()
      await page.getByLabel('Message', { exact: true }).fill('Unsent quick draft')
      await navigate(page, '/browse/2')
      await page.getByRole('button', { name: 'Message Chosen borrower', exact: true }).click()
      await page.locator('.chat-send .ds-message-reference').getByRole('link', { name: 'Projector', exact: true }).waitFor()
      assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), '')
      assert.equal(new URL(page.url()).searchParams.get('conversation'), '1')
      await navigate(page, '/bookings/113')
      await page.getByRole('button', { name: 'Message owner', exact: true }).click()
      await page.locator('.chat-send .ds-message-reference').getByRole('link', { name: 'Projector', exact: true }).waitFor()

      // Item requests support direct opening and the existing listing/offer form.
      await navigate(page, '/requests?request=1')
      await page.getByRole('button', { name: 'Message requester', exact: true }).click()
      await page.locator('.chat-send .ds-message-reference').getByRole('link', { name: 'Rice cooker', exact: true }).waitFor()
      assert.equal(new URL(page.url()).searchParams.get('conversation'), id)
      assert.equal(direct().messages.length, 3)
      await navigate(page, '/requests?request=1')
      await page.getByRole('button', { name: 'Remove item request reference' }).click()
      await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Item response without card')
      await page.getByRole('button', { name: 'Send message in chat', exact: true }).click()
      await page.locator('.chat-bubble').filter({ hasText: 'Item response without card' }).waitFor()
      assert.equal(data.conversations.find((chat) => chat.listingId === 1).messages.at(-1).reference, undefined)
      const receiverContext = await browser.newContext({ viewport })
      const receiver = await receiverContext.newPage()
      await signIn(receiver, 'student-2')
      await navigate(receiver, `/inbox?conversation=${id}`)
      await receiver.locator('.chat-messages .ds-message-reference').getByRole('link', { name: 'USB-C phone charger', exact: true }).waitFor()
      await receiver.getByRole('heading', { name: 'Online owner', exact: true }).waitFor()
      assert.equal(await receiver.locator('.chat-send .ds-message-reference').count(), 0)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      assert.deepEqual(errors, [])
      await receiverContext.close()
      await context.close()
      console.log(`PASS ${viewport.width}px: recipient, no auto-send, keyboard removal, delayed failure/retry, reload/history, source isolation, listing/booking/item entry points and receiver`)
    }
  }
} finally {
  await browser?.close()
  await vite?.close()
  await backend.close()
}
