import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createTestApp } from '../../../back-end/test/helpers/app.js'
import { startTestServer } from '../../../back-end/test/helpers/server.js'
import { mockResponse } from '../fixtures.js'

// Synthetic local accounts and records. This script never contacts a live provider.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const data = mockResponse()
for (const user of data.users) Object.assign(user, { kind: 'demo', authVersion: 0 })
data.conversations[0].messages = Array.from({ length: 30 }, (_, index) => ({
  id: index + 1, senderId: index % 2 ? 'owner-1' : 'student-2', type: 'text',
  text: `Pickup detail ${index + 1}. We can meet beside the library after class.`,
  sentAt: `2026-11-01T09:${String(index).padStart(2, '0')}:00Z`,
}))
data.conversations.push({ id: 2, listingId: 1, participantIds: ['owner-1', 'student-2'], messages: [] })
const backend = await startTestServer(createTestApp({ store: { load: async () => data }, demoLogin: true }))
let vite, browser
try {
  vite = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), configLoader: 'runner',
    cacheDir: '/tmp/dormshare-desktop-inbox-vite', server: { host: '127.0.0.1', port: 0, proxy: { '/api': backend.baseUrl } } })
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) })
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  const navigate = (path) => page.evaluate((path) => { history.pushState({}, '', path); dispatchEvent(new PopStateEvent('popstate')) }, path)
  await page.goto(`${origin}/login`)
  await page.getByLabel('Sample user', { exact: true }).selectOption('owner-1')
  await page.getByRole('button', { name: 'Sign in to demo', exact: true }).click()
  await page.waitForURL('**/browse')
  await navigate('/inbox')
  await page.getByRole('heading', { name: 'Your conversations, together' }).waitFor()
  const threadLink = (id) => page.locator(`.chat-sidebar a[href="/inbox?conversation=${id}"]`)
  await threadLink(1).focus()
  await page.keyboard.press('Enter')
  await page.getByLabel('Message', { exact: true }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('conversation'), '1')
  assert.equal(await threadLink(1).getAttribute('aria-current'), 'true')
  assert.equal(await page.getByRole('main').count(), 1)
  assert.equal(await page.getByRole('heading', { level: 1 }).count(), 1)
  assert.equal(await page.getByRole('heading', { name: 'Online borrower', exact: true }).count(), 1)
  for (const viewport of [{ width: 1366, height: 768 }, { width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport)
    const geometry = await page.locator('.chat-send').evaluate((element) => {
      const bounds = element.getBoundingClientRect()
      return { top: bounds.top, bottom: bounds.bottom, height: innerHeight, overflow: document.documentElement.scrollWidth > innerWidth }
    })
    assert.ok(geometry.top >= 81 && geometry.bottom <= geometry.height, `composer fits ${viewport.width}x${viewport.height}: ${JSON.stringify(geometry)}`)
    assert.equal(geometry.overflow, false)
  }
  const history = page.getByRole('list', { name: 'Message history' })
  const initialScroll = await history.evaluate((element) => ({ top: element.scrollTop, height: element.clientHeight, total: element.scrollHeight }))
  assert.ok(initialScroll.total > initialScroll.height && initialScroll.top > 0)
  await history.focus()
  await page.keyboard.press('Home')
  await page.waitForTimeout(300)
  assert.ok(await history.evaluate((element) => element.scrollTop) < initialScroll.top, 'keyboard scrolls message history')
  await page.getByLabel('Message', { exact: true }).fill('First conversation draft')
  await threadLink(2).click()
  await page.getByText('No messages yet. Send a message to start making plans.').waitFor()
  assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), '')
  await page.getByLabel('Message', { exact: true }).fill('Sent from the split view')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await page.locator('.chat-bubble').filter({ hasText: 'Sent from the split view' }).waitFor()
  assert.equal(data.conversations[1].messages.at(-1).text, 'Sent from the split view')
  await page.goBack()
  await threadLink(1).waitFor()
  await page.locator('.chat-bubble').filter({ hasText: 'Pickup detail 30.' }).waitFor()
  await page.reload()
  await page.getByLabel('Message', { exact: true }).waitFor()
  assert.equal(await threadLink(1).getAttribute('aria-current'), 'true', 'deep link survives reload')

  // A list response started before a chat was opened must not roll back its cache.
  await navigate('/inbox')
  await threadLink(2).waitFor()
  let releaseSidebar, startedSidebar, finishedSidebar
  const heldSidebar = new Promise((resolve) => { releaseSidebar = resolve })
  const sidebarStarted = new Promise((resolve) => { startedSidebar = resolve })
  const sidebarFinished = new Promise((resolve) => { finishedSidebar = resolve })
  let holdOnce = true
  await page.route('**/api/conversations', async (route) => {
    if (!holdOnce || route.request().method() !== 'GET') return route.continue()
    holdOnce = false
    const response = await route.fetch()
    const json = await response.json()
    startedSidebar()
    await heldSidebar
    await route.fulfill({ response, json })
    finishedSidebar()
  })
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await sidebarStarted
  await threadLink(2).click()
  await page.getByLabel('Message', { exact: true }).fill('Newer than the sidebar response')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await page.locator('.chat-bubble').filter({ hasText: 'Newer than the sidebar response' }).waitFor()
  await navigate('/inbox')
  releaseSidebar()
  await sidebarFinished
  await page.waitForTimeout(100)
  const cachedMessages = await page.evaluate(async () => {
    const cache = await import('/src/services/mockDataService.js')
    return cache.getConversations().find((conversation) => conversation.id === 2).messages.map((message) => message.text)
  })
  assert.ok(cachedMessages.includes('Newer than the sidebar response'), 'late list response preserves newer shared chat cache')
  await threadLink(1).click()
  await page.getByLabel('Message', { exact: true }).waitFor()

  // Resizing keeps the mounted thread and draft, and removes the sidebar timer.
  await page.getByLabel('Message', { exact: true }).fill('Draft across resize')
  await page.setViewportSize({ width: 390, height: 700 })
  await page.locator('.chat-sidebar').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.chat-sidebar').count(), 0)
  assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'Draft across resize')
  let listRequests = 0
  const countList = (request) => { if (new URL(request.url()).pathname === '/api/conversations') listRequests += 1 }
  page.on('request', countList)
  await page.waitForTimeout(5500)
  assert.equal(listRequests, 0, 'selected mobile conversation has no hidden list polling')
  page.off('request', countList)
  await page.getByRole('link', { name: '← Messages', exact: true }).click()
  await threadLink(1).waitFor()
  assert.equal(new URL(page.url()).searchParams.has('conversation'), false)
  assert.equal(await page.locator('.chat-thread').count(), 0)
  await threadLink(1).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { name: 'Online borrower', exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'chat-participant-heading', 'mobile selection restores useful focus')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  assert.deepEqual(errors, [])
  await context.close()
  console.log('PASS: desktop split view, selected URLs, short viewport composer, keyboard history, send, drafts, stale sidebar cache protection, mobile back and no hidden polling')
} finally {
  await browser?.close()
  await vite?.close()
  await backend.close()
}
