// Real React and Express checks. Every account, item and conversation is synthetic.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createTestApp, fixtureToken } from '../../../back-end/test/helpers/app.js'
import { startTestServer } from '../../../back-end/test/helpers/server.js'
import { mockResponse } from '../fixtures.js'

const engines = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const data = mockResponse()
for (const user of data.users) Object.assign(user, { kind: 'demo', authVersion: 0 })
data.users[0].name = 'Alexandra Morgan Rivera Chen'
data.users[1].name = 'Jamie Christopher Bennett Williams'
Object.assign(data.users[0], { kind: 'registered', email: 'alexandra@example.test', emailVerified: true, displayName: data.users[0].name, campusArea: 'Community center' })
for (const [index, rental] of data.rentals.entries()) {
  rental.startDate = `2099-01-${String(index * 2 + 1).padStart(2, '0')}`
  rental.endDate = `2099-01-${String(index * 2 + 3).padStart(2, '0')}`
}
data.listings[1].description = 'A compact projector with an HDMI cable and carrying case. Useful for movie nights and presentations.'
for (let i = 3; i <= 14; i++) data.listings.push({ ...data.listings[i % 2], id: i, title: i === 3 ? 'Portable multimedia projector with adjustable stand and a complete collection of presentation cables' : ['Folding camp chair', 'Electric kettle', 'Camera tripod', 'Study desk lamp'][i % 4], price: i + 0.5 })
for (let i = 2; i <= 12; i++) data.conversations.push({ ...data.conversations[0], id: i, listingId: i + 1, messages: [{ id: i * 100, senderId: 'student-2', type: 'text', text: i === 2 ? 'A longer pickup note with enough detail to wrap across several lines. I can meet by the community center after the afternoon study group finishes.' : 'Is this still available for this weekend?', sentAt: '2026-11-01T09:00:00Z' }] })
for (let i = 3; i <= 12; i++) data.itemRequests.push({ ...data.itemRequests[0], id: i, itemName: i === 3 ? 'A large rice cooker with a steaming basket and enough capacity for our neighborhood study group' : ['Cooking pot', 'Extension cable', 'Folding table', 'Bluetooth speaker'][i % 4], details: 'Looking to borrow this for a small community study group. We can collect it and return it clean.' })
const app = createTestApp({ store: { load: async () => data }, demoLogin: true })
const server = await startTestServer(app)
const root = process.env.FRONTEND_ROOT || fileURLToPath(new URL('../../', import.meta.url))
const screenshotDir = process.env.SCREENSHOT_DIR
const diagnostics = process.env.DESKTOP_DIAGNOSTICS === '1'
const engineName = process.env.DESKTOP_BROWSER || 'chromium'
assert.ok(['chromium', 'firefox', 'webkit'].includes(engineName), 'Choose chromium, firefox or webkit with DESKTOP_BROWSER')
const metrics = []
let vite
let browser
const errors = []
const escapedRequests = []
for (let i = 3; i <= 28; i++) data.conversations[0].messages.push({ id: i, senderId: i % 2 ? 'owner-1' : 'student-2', type: 'text', text: ['Would Saturday afternoon work for pickup?', 'Yes, I can meet you outside the community center.', 'Thanks. I will bring the carrying case back with the projector.', 'The HDMI cable is included too.', 'That sounds great. I will return everything clean and packed.', 'See you then. Send me a message when you arrive.'][i % 6], sentAt: '2026-11-01T09:10:00Z' })
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="#eee6f3"/><circle cx="80" cy="60" r="28" fill="#57068c"/></svg>'
const desktopSizes = [[1280,720],[1366,768],[1440,900],[1920,1080],[2560,1440]]
// A 640 CSS pixel viewport models the available layout width of 1280px at 200%.
// This is a reflow check. It does not claim to change the browser zoom setting.
const reflowSizes = [[640,360],[720,450],[390,844],[320,720]]
try {
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true })
  vite = await createServer({ root, server: { host: '127.0.0.1', port: 0, proxy: { '/api': server.baseUrl } } })
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await engines[engineName].launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) })
  for (const [width, height] of [...desktopSizes, ...reflowSizes]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' })
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.origin === origin) return route.continue()
      if (url.hostname === 'photos.fixture.invalid') return route.fulfill({ contentType: 'image/svg+xml', body: svg })
      escapedRequests.push(url.href)
      return route.abort()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(7000)
    page.on('pageerror', (error) => errors.push(error.message))
    const visit = async (path, ready) => {
      await page.goto(`${origin}${path}`)
      await page.locator(ready || 'main h1').first().waitFor()
      await page.evaluate(async () => { await document.fonts.ready; await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))) })
    }
    const measure = async (path) => {
      const result = await page.evaluate(() => {
        const main = document.querySelector('main')
        const rect = main.getBoundingClientRect()
        const nav = document.querySelector('.ds-navbar')
        const visible = (node) => Boolean(node.offsetWidth || node.offsetHeight || node.getClientRects().length)
        const clipped = [...document.querySelectorAll('main button,main input,main select,main textarea,main a,.ds-navbar button,.ds-navbar a')].filter(visible).filter((node) => { const r=node.getBoundingClientRect(); return r.left < -1 || r.right > innerWidth + 1 }).map((node) => node.textContent?.trim().slice(0,80) || node.getAttribute('aria-label') || node.tagName)
        return { overflow: document.documentElement.scrollWidth > innerWidth, mainWidth: Math.round(rect.width), mainTop: Math.round(rect.top), navHeight: Math.round(nav.getBoundingClientRect().height), navPosition: getComputedStyle(nav).position, columns: [...main.querySelectorAll('.ds-catalog-grid,.request-board-grid,.chat-workspace-panels,.dashboard-grid')].map((node) => ({ selector: node.className, columns: getComputedStyle(node).gridTemplateColumns })), clipped }
      })
      metrics.push({ width, height, path, ...result })
      assert.equal(result.overflow, false, `${width}x${height} document overflow on ${path}`)
      assert.deepEqual(result.clipped, [], `${width}x${height} clipped controls on ${path}`)
      if (width >= 1024) {
        assert.equal(result.navPosition, 'sticky', `${width}px desktop navigation stays available`)
        assert.ok(result.navHeight <= 90, `${width}px navigation stays on one row`)
        if (['/login', '/setup-profile'].includes(path)) assert.ok(result.mainWidth <= 664, `${width}px ${path} keeps form fields readable`)
        if (['/profile', '/bookings/113/review', '/report?listingId=3', '/bookings/101'].includes(path)) assert.ok(result.mainWidth <= 784, `${width}px ${path} keeps text readable`)
      }
    }
    for (const [path, ready] of [['/', '.ds-welcome'], ['/browse', '.ds-listing-card'], ['/browse/3', '.ds-detail-price'], ['/login', '#loginEmail']]) {
      await visit(path, ready)
      await measure(path)
      if (screenshotDir && width === 1440 && path !== '/login') await page.screenshot({ path: `${screenshotDir}/${path === '/' ? 'welcome-desktop' : path === '/browse' ? 'marketplace-desktop' : 'listing-desktop'}.png`, fullPage: true, animations: 'disabled' })
    }
    await visit('/', '#welcome-search')
    const welcomeInput = page.getByRole('searchbox', { name: 'What do you need?', exact: true })
    const welcomeSubmit = page.getByRole('button', { name: 'Search items', exact: true })
    if (width >= 1024) {
      const bounds = await welcomeSubmit.boundingBox()
      assert.ok(bounds.y + bounds.height <= height, `${width}x${height} welcome search is visible`)
    }
    await welcomeInput.fill('  projector  ')
    await welcomeInput.press('Enter')
    await page.getByRole('searchbox', { name: 'Search items', exact: true }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('search'), 'projector')
    await visit('/', '#welcome-search')
    await welcomeInput.fill('desk lamp')
    await welcomeSubmit.click()
    await page.getByRole('searchbox', { name: 'Search items', exact: true }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('search'), 'desk lamp')
    await visit('/', '#welcome-search')
    await welcomeInput.fill('   ')
    await welcomeSubmit.click()
    await page.getByRole('searchbox', { name: 'Search items', exact: true }).waitFor()
    assert.equal(new URL(page.url()).search, '')
    await visit('/', '#welcome-search')
    await page.getByRole('link', { name: 'Browse items', exact: true }).click()
    await page.waitForURL('**/browse')
    const token = await fixtureToken(app, 'owner-1')
    await page.evaluate((token) => localStorage.setItem('dormshare-session-token', token), token)
    for (const [path, ready] of [['/requests-board','.request-board-grid'],['/listings','.ds-management-section article'],['/renter-dashboard','main h1'],['/owner-dashboard','main h1'],['/notifications','.notifications-item'],['/inbox','.chat-row'],['/inbox?conversation=1','input#chat-message'],['/bookings/101','main h1'],['/profile','main h1'],['/setup-profile','#displayName'],['/bookings/113/review','#reviewComment'],['/requests?new','#request-create-itemName'],['/report?listingId=3','form.report-form']]) {
      await visit(path, ready)
      await measure(path)
      if (screenshotDir && width === 1440 && ['/requests-board','/inbox?conversation=1','/bookings/101','/listings'].includes(path)) {
        if (path === '/inbox?conversation=1') await page.locator('.chat-messages').evaluate((node) => { node.scrollTop = 0 })
        await page.screenshot({ path: `${screenshotDir}/${({ '/requests-board':'requests-desktop','/inbox?conversation=1':'conversation-offer-desktop','/bookings/101':'booking-summary-desktop','/listings':'my-listings-desktop' })[path]}.png`, fullPage: true, animations: 'disabled' })
      }
    }
    // Browser keyboard navigation must reveal the target below the sticky header.
    await visit('/browse', '.ds-listing-card')
    await page.keyboard.press('Tab')
    await page.getByRole('link', { name: 'Skip to content', exact: true }).focus()
    await page.keyboard.press('Enter')
    assert.equal(await page.locator('#main-content').evaluate((node) => node === document.activeElement), true, `${width}px skip link target`)
    const search = page.getByRole('searchbox', { name: 'Search items', exact: true })
    await search.click()
    await search.fill('projector')
    await page.getByText(`${data.listings.filter((item) => `${item.title} ${item.description}`.toLowerCase().includes('projector')).length} items found`, { exact: true }).waitFor()
    assert.equal(await search.evaluate((node) => document.activeElement === node), true, `${width}px filter keeps keyboard focus`)
    assert.equal(new URL(page.url()).searchParams.get('search'), 'projector')
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click()
    await page.getByText('14 items found', { exact: true }).waitFor()
    const card = page.locator('.ds-listing-card').first()
    await card.hover()
    const focused = card.getByRole('link').first()
    await focused.focus()
    await page.keyboard.press('Enter')
    await page.locator('.ds-detail-price').waitFor()
    await measure('/browse via keyboard')

    await visit('/renter-dashboard#saved-items-heading', '#saved-items-heading')
    const hashTarget = await page.locator('#saved-items-heading').boundingBox()
    const headerBottom = await page.locator('.ds-navbar').evaluate((node) => node.getBoundingClientRect().bottom)
    if (width >= 1024) assert.ok(hashTarget.y >= headerBottom - 1, `${width}px hash target is hidden by sticky header`)

    await visit('/requests?new', '#request-create-itemName')
    await page.getByRole('button', { name: 'Post request', exact: true }).click()
    const requestItem = page.getByLabel('What do you need?', { exact: true })
    assert.equal(await requestItem.evaluate((node) => document.activeElement === node), true, `${width}px invalid request restores field focus`)
    const requestBounds = await requestItem.boundingBox()
    if (width >= 1024) assert.ok(requestBounds.y >= (await page.locator('.ds-navbar').boundingBox()).height, `${width}px invalid request field is below header`)
    await visit('/inbox?conversation=1', '#chat-message')
    const history = page.getByRole('list', { name: 'Message history', exact: true })
    if (width >= 1024) {
      assert.equal(await page.locator('.chat-sidebar').isVisible(), true, `${width}px sidebar stays open`)
      assert.equal(await page.locator('.chat-row[aria-current="true"]').count(), 1)
      const panel = await page.locator('.chat-workspace-panels').boundingBox()
      const sidebar = await page.locator('.chat-sidebar').boundingBox()
      const thread = await page.locator('.chat-thread').boundingBox()
      assert.ok(sidebar.x + sidebar.width <= thread.x + 1, `${width}px inbox panes are side by side`)
      const availablePanelWidth = await page.locator('main').evaluate((node) => node.clientWidth - parseFloat(getComputedStyle(node).paddingLeft) - parseFloat(getComputedStyle(node).paddingRight))
      assert.ok(panel.width >= availablePanelWidth - 1, `${width}px inbox uses the page content width`)
      assert.equal(await history.evaluate((node) => node.scrollHeight > node.clientHeight), true, `${width}px history scrolls independently`)
      const sidebarScroll = page.locator('.chat-conversation-list')
      assert.equal(await sidebarScroll.evaluate((node) => node.scrollHeight > node.clientHeight), true, `${width}px sidebar scrolls independently`)
      await history.hover()
      await page.mouse.wheel(0, -400)
      await page.getByLabel('Message', { exact: true }).click()
      const composer = await page.getByLabel('Message', { exact: true }).boundingBox()
      assert.ok(composer.y >= 80 && composer.y + composer.height <= height + 1, `${width}x${height} composer can be revealed`)
      console.log(`${engineName} ${width}x${height}: inbox panel bottom ${Math.round(panel.y + panel.height)}, composer bottom ${Math.round(composer.y + composer.height)}`)
    } else {
      assert.equal(await page.locator('.chat-sidebar').count(), 0, `${width}px conversation keeps mobile focus`)
    }
    const draft = ['Thanks. I can collect it at the community center tomorrow afternoon.', 'I will bring the carrying case and all the cables back on Sunday.', 'That works for me. I will message you when I arrive.', 'Could we meet by the main entrance at four?', 'I will check the projector and accessories together at pickup.', 'The pickup location works well. Thank you for arranging this.', 'I can bring a bag for the cables as well.', 'I will send an update before the return.', 'Thanks for confirming the details. See you tomorrow.'][[...desktopSizes, ...reflowSizes].findIndex(([value]) => value === width)]
    await page.getByLabel('Message', { exact: true }).fill(draft)
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await page.getByText(draft, { exact: true }).waitFor()
    assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), '')
    const opener = page.getByRole('button', { name: 'Make / counter offer', exact: true })
    await opener.click()
    await page.getByRole('dialog').waitFor()
    await page.keyboard.press('Escape')
    assert.equal(await page.getByRole('dialog').count(), 0)
    assert.equal(await opener.evaluate((node) => document.activeElement === node), true, `${width}px dialog restores focus`)
    if (width >= 1024) {
      const lastThread = page.locator('.chat-sidebar .chat-row').last()
      const threadHref = await lastThread.getAttribute('href')
      await lastThread.focus()
      await page.keyboard.press('Enter')
      await page.waitForURL(`${origin}${threadHref}`)
      await page.getByLabel('Message', { exact: true }).waitFor()
      assert.equal(await page.locator('.chat-sidebar').isVisible(), true)
      assert.equal(await page.locator('.chat-row[aria-current="true"]').count(), 1)
    }
    if (width === 1280) {
      // A preserved reference and send error must remain usable on short laptops.
      const originalName = data.users[1].name
      const originalTitle = data.listings[1].title
      data.users[1].name = 'Jamie Christopher Bennett Williams Alexandra Morgan Rivera Chen Community Member'.padEnd(80, 's')
      data.listings[1].title = 'Portable multimedia projector with adjustable stand and presentation accessories'.padEnd(80, 's')
      await visit('/browse', '.ds-listing-card')
      await page.evaluate(({ title }) => {
        history.pushState({ usr: { entryId: 'crowded-desktop-regression', draftReference: {
          type: 'listing', id: 2, available: true, title, href: '/browse/2',
        } }, key: 'crowded-desktop-regression' }, '', '/inbox?conversation=1')
        dispatchEvent(new PopStateEvent('popstate'))
      }, { title: data.listings[1].title })
      await page.locator('.chat-send .ds-message-reference').waitFor()
      await page.route('**/api/conversations/1/messages', (route) => route.fulfill({
        status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Temporary send failure. Please try again.' }),
      }))
      await page.getByLabel('Message', { exact: true }).fill('Keep this draft after the failed send.')
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await page.getByRole('alert').filter({ hasText: 'Could not update this conversation.' }).waitFor()
      assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'Keep this draft after the failed send.')
      const footer = page.locator('.chat-thread-footer')
      const footerBounds = await footer.boundingBox()
      const panelBounds = await page.locator('.chat-workspace-panels').boundingBox()
      assert.ok(footerBounds.y + footerBounds.height <= panelBounds.y + panelBounds.height + 1, 'crowded footer stays inside the panel')
      assert.ok(await footer.evaluate((node) => node.scrollHeight > node.clientHeight), 'crowded footer has a scroll fallback')
      for (const control of [page.getByLabel('Message', { exact: true }), page.getByRole('button', { name: 'Send', exact: true }), page.getByRole('link', { name: 'Report conversation', exact: true })]) {
        await control.focus()
        // Firefox finishes native focus scrolling on its rendering frames.
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const bounds = await control.boundingBox()
        assert.ok(bounds.y >= footerBounds.y - 1 && bounds.y + bounds.height <= footerBounds.y + footerBounds.height + 1, `focused chat controls can be fully revealed: ${JSON.stringify({ text: await control.innerText(), bounds, footerBounds, scroll: await footer.evaluate((node) => ({ top: node.scrollTop, height: node.clientHeight, total: node.scrollHeight })) })}`)
      }
      data.users[1].name = originalName
      data.listings[1].title = originalTitle
    }
    await context.close()
  }
  assert.deepEqual(errors, [], 'React page errors')
  assert.deepEqual(escapedRequests, [], 'Unexpected external requests')
  if (process.env.DESKTOP_METRICS) await writeFile(process.env.DESKTOP_METRICS, JSON.stringify(metrics, null, 2))
  console.log(`Passed ${metrics.length} ${engineName} local desktop, small screen and CSS reflow layout checks. No external requests or React errors.`)
  if (diagnostics) console.log(JSON.stringify(metrics.filter(({ width }) => width === 1440 || width === 2560), null, 2))
} finally {
  await browser?.close()
  await vite?.close()
  await server.close()
}
