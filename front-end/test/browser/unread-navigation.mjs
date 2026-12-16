import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createTestApp, fixtureToken } from '../../../back-end/test/helpers/app.js'
import { startTestServer } from '../../../back-end/test/helpers/server.js'
import { mockResponse } from '../fixtures.js'

// Local synthetic accounts only. No Atlas, private env files or real messages.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const root = fileURLToPath(new URL('../../', import.meta.url))
const browser = await chromium.launch({ headless: true,
  ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}),
})
try {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 740 }, { width: 320, height: 640 }]) {
    const data = mockResponse()
    for (const user of data.users) Object.assign(user, { kind: 'demo', authVersion: 0 })
    data.conversations[0].messages = [{ id: 1, senderId: 'owner-1', type: 'text', text: 'Synthetic unread message', sentAt: new Date().toISOString() }]
    const app = createTestApp({ store: { load: async () => data }, demoLogin: true })
    const backend = await startTestServer(app)
    const vite = await createServer({ root, configLoader: 'runner', logLevel: 'silent',
      cacheDir: '/tmp/dormshare-unread-vite-cache',
      server: { host: '127.0.0.1', port: 0, proxy: { '/api': backend.baseUrl } },
    })
    let context
    try {
      await vite.listen()
      const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
      context = await browser.newContext({ viewport })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      const nav = page.getByRole('navigation', { name: viewport.width >= 768 ? 'Desktop navigation' : 'Mobile navigation', exact: true })
      const header = page.getByRole('navigation', { name: viewport.width >= 768 ? 'Desktop navigation' : 'Mobile header actions', exact: true })
      const messageLink = nav.locator('a[href="/inbox"]')
      const bell = header.locator('a[href="/notifications"]')
      const waitMessages = (count) => page.waitForFunction(({ selector, count }) => {
        const link = document.querySelector(selector)
        return link && (count ? link.getAttribute('aria-label') === `Messages, ${count} unread conversation${count === 1 ? '' : 's'}` : !link.querySelector('.ds-navbar-badge'))
      }, { selector: `${viewport.width >= 768 ? '.ds-desktop-nav' : '.ds-mobile-nav'} a[href="/inbox"]`, count })

      await page.goto(`${origin}/login`)
      await page.getByLabel('Sample user', { exact: true }).selectOption('student-2')
      await page.getByRole('button', { name: 'Sign in to demo', exact: true }).click()
      await page.waitForURL('**/browse')
      await waitMessages(1)
      assert.equal(await messageLink.locator('.ds-navbar-badge').innerText(), '1')
      assert.ok(Number(await bell.locator('.ds-navbar-badge').innerText()) > 0)

      await messageLink.click()
      await page.getByRole('heading', { name: 'Messages', exact: true }).waitFor()
      await waitMessages(1)
      await page.locator('.chat-row').first().click()
      await page.locator('.chat-bubble').filter({ hasText: 'Synthetic unread message' }).waitFor()
      await waitMessages(0)
      await page.reload()
      await page.locator('.chat-bubble').filter({ hasText: 'Synthetic unread message' }).waitFor()
      await waitMessages(0)

      await bell.click()
      const messageAlert = page.locator('.notifications-item').filter({ has: page.getByRole('heading', { name: 'New message', exact: true }) })
      await messageAlert.getByRole('button', { name: /^Mark as unread for/ }).click()
      await waitMessages(1)
      await page.getByRole('button', { name: 'Mark all as read', exact: true }).click()
      await waitMessages(0)
      await page.waitForFunction((selector) => !document.querySelector(selector)?.querySelector('.ds-navbar-badge'),
        `${viewport.width >= 768 ? '.ds-desktop-nav' : '.ds-mobile-header-nav'} a[href="/notifications"]`)

      const response = await fetch(`${backend.baseUrl}/api/conversations/1/messages`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await fixtureToken(app, 'owner-1')}` },
        body: JSON.stringify({ text: 'A fresh synthetic reply' }),
      })
      assert.equal(response.status, 201)
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await waitMessages(1)
      await nav.getByRole('link', { name: 'Browse', exact: true }).click()
      await page.getByRole('heading', { name: 'Listings', exact: true }).waitFor()
      await waitMessages(1)
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.screenshot({ path: `/tmp/dormshare-298-${viewport.width}.png` })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'navigation must fit the viewport')

      await page.addInitScript(() => {
        if (sessionStorage.getItem('synthetic-hidden') === 'yes') {
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
        }
      })
      await page.evaluate(() => sessionStorage.setItem('synthetic-hidden', 'yes'))
      let readRequests = 0
      page.on('request', (request) => { if (request.method() === 'PATCH' && request.url().includes('/api/notifications/message-')) readRequests += 1 })
      await page.goto(`${origin}/inbox?conversation=1`)
      await page.locator('.chat-bubble').filter({ hasText: 'A fresh synthetic reply' }).waitFor()
      await page.waitForTimeout(100)
      assert.equal(readRequests, 0, 'a loaded hidden conversation must not mark its message read')
      const acknowledged = page.waitForResponse((response) => response.request().method() === 'PATCH' && response.url().includes('/api/notifications/message-') && response.status() === 200)
      await page.evaluate(() => {
        sessionStorage.removeItem('synthetic-hidden')
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await acknowledged
      await waitMessages(0)

      await nav.getByRole('link', { name: 'Profile', exact: true }).click()
      await page.getByRole('button', { name: 'Sign out', exact: true }).last().click()
      await page.waitForURL((url) => url.pathname === '/' || url.pathname === '/login')
      assert.equal(await page.locator('.ds-navbar-badge').count(), 0)
      await page.goto(`${origin}/login`)
      await page.getByLabel('Sample user', { exact: true }).selectOption('owner-1')
      await page.getByRole('button', { name: 'Sign in to demo', exact: true }).click()
      await page.waitForURL('**/browse')
      await bell.locator('.ds-navbar-badge').waitFor()
      await waitMessages(0)
      assert.deepEqual(errors, [])
      console.log(`PASS unread navigation at ${viewport.width}px: read/unread, read-all, incoming reply, reload, visibility and account isolation`)
    } finally {
      await context?.close()
      await vite.close()
      await backend.close()
    }
  }
} finally {
  await browser.close()
}
