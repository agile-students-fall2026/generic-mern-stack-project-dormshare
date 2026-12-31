// Uses the real React build with a local synthetic API. No production services are called.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'
import { createTokenService } from '../back-end/services/tokens.js'
import { test } from 'node:test'
import { createApp } from '../back-end/app.js'
import { mockResponse } from '../front-end/test/fixtures.js'

const frontendRequire = createRequire(new URL('../front-end/package.json', import.meta.url))
const playwrightModule = await import(process.env.PLAYWRIGHT_MODULE || frontendRequire.resolve('playwright'))
const playwright = playwrightModule.chromium ? playwrightModule : playwrightModule.default

async function fixture(t) {
  const data = mockResponse()
  data.listings = Array.from({ length: 12 }, (_, index) => ({
    ...data.listings[0], id: index + 1, title: ['Desk lamp', 'Projector', 'Camera tripod', 'Toolkit'][index % 4] + (index > 3 ? ` ${index + 1}` : ''),
    category: index % 2 ? 'Electronics' : 'Study supplies', price: index + 3,
    description: 'A useful item to borrow from someone nearby. Return it clean and ready for the next member.',
    image: '/listing-images/placeholder.png',
  }))
  const app = createApp({ store: { load: async () => data }, demoLogin: true, tokens: createTokenService({ secret: randomBytes(32).toString('hex') }) })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const browser = await playwright.chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE } : {}) })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort())
  t.after(() => assert.deepEqual(errors, []))
  return { page, origin: `http://127.0.0.1:${server.address().port}` }
}

async function noOverflow(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Page fits the viewport')
}

test('catalog density, sorting, image navigation and filter return work on desktop and mobile', async (t) => {
  const { page, origin } = await fixture(t)
  await page.goto(`${origin}/browse`)
  await page.getByText('12 items found', { exact: true }).waitFor()
  assert.equal(await page.getByRole('article').first().getByRole('heading').innerText(), 'Toolkit 12')
  for (const [width, height, expectedColumns] of [[1366, 768, 3], [1440, 900, 4], [1920, 1080, 4], [390, 844, 1], [320, 740, 1]]) {
    await page.setViewportSize({ width, height })
    await noOverflow(page)
    const cards = await page.getByRole('article').evaluateAll((items) => items.map((item) => {
      const { x, y, width, height } = item.getBoundingClientRect()
      return { x, y, width, height }
    }))
    assert.equal(cards.filter((card) => card.y === cards[0].y).length, expectedColumns)
    if (width >= 1024) {
      assert.ok(cards[0].y + cards[0].height <= height, `The first catalog row fits at ${width}: ${JSON.stringify(cards[0])}`)
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByLabel('Sort by', { exact: true }).selectOption('price-asc')
  await page.getByRole('article').first().getByRole('heading', { name: 'Desk lamp', exact: true }).waitFor()
  await page.getByLabel('Sort by', { exact: true }).selectOption('title')
  await page.getByRole('article').first().getByRole('heading', { name: 'Camera tripod', exact: true }).waitFor()
  await page.getByLabel('Sort by', { exact: true }).selectOption('price-desc')
  await page.waitForURL('**/browse?sort=price-desc')
  assert.equal(await page.getByRole('article').first().getByRole('heading').innerText(), 'Toolkit 12')
  await page.getByLabel('Category', { exact: true }).selectOption('Electronics')
  await page.getByText('6 items found', { exact: true }).waitFor()
  const returnUrl = new URL(page.url())
  assert.equal(returnUrl.pathname, '/browse')
  assert.deepEqual([...returnUrl.searchParams].sort(), [['category', 'Electronics'], ['sort', 'price-desc']])
  await page.getByRole('link', { name: 'View Toolkit 12', exact: true }).click()
  await page.getByRole('heading', { name: 'Toolkit 12', exact: true }).waitFor()
  await page.getByRole('link', { name: 'Back to browse', exact: true }).click()
  const restoredUrl = new URL(page.url())
  assert.equal(restoredUrl.pathname, returnUrl.pathname)
  assert.deepEqual([...restoredUrl.searchParams].sort(), [...returnUrl.searchParams].sort())
  await page.reload()
  await page.getByText('6 items found', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('Sort by', { exact: true }).inputValue(), 'price-desc')
  await page.getByLabel('Search items', { exact: true }).fill('No matching fixture')
  await page.getByRole('heading', { name: 'No items found', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Show all items', exact: true }).click()
  await page.getByText('12 items found', { exact: true }).waitFor()
})

test('detail action panel fits desktop, dates validate and guest actions preserve their destination', async (t) => {
  const { page, origin } = await fixture(t)
  for (const [width, height] of [[1366, 768], [1440, 900], [1920, 1080], [390, 844], [320, 740]]) {
    await page.setViewportSize({ width, height })
    await page.goto(`${origin}/browse/1`)
    const request = page.getByRole('button', { name: 'Sign in to request rental', exact: true })
    await request.waitFor()
    await noOverflow(page)
    if (process.env.BROWSER_ARTIFACT_DIR) await page.screenshot({ path: `${process.env.BROWSER_ARTIFACT_DIR}/marketplace-detail-${width}.png` })
    if (width >= 1024) {
      const bounds = await request.boundingBox()
      assert.ok(bounds.y + bounds.height <= height, 'The rental action is visible without scrolling on desktop')
      const content = await page.locator('.ds-item-content').boundingBox()
      const panel = await page.getByRole('complementary', { name: 'Rental details' }).boundingBox()
      assert.ok(panel.x >= content.x + content.width, 'The action panel sits beside the item')
    }
    await page.getByText('Check calendar availability', { exact: true }).click()
    await page.getByRole('heading', { name: 'Item availability', exact: true }).waitFor()
    await noOverflow(page)
  }
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1)
  const later = new Date(); later.setDate(later.getDate() + 3)
  const iso = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  await page.getByLabel('Pickup date', { exact: true }).fill(iso(tomorrow))
  await page.getByLabel('Return date', { exact: true }).fill(iso(later))
  await page.getByText('2 days · Estimated total: $6.00', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Sign in to request rental', exact: true }).click()
  await page.waitForURL('**/login')
  assert.equal(await page.evaluate(() => history.state.usr.from), `/listings/1/request?start=${iso(tomorrow)}&end=${iso(later)}`)
})

test('catalog request errors can retry and keyboard focus reaches the search field', async (t) => {
  const { page, origin } = await fixture(t)
  let fail = true
  await page.route('**/api/listings', (route) => fail ? route.fulfill({ status: 503, json: { error: 'Synthetic outage.' } }) : route.continue())
  await page.goto(`${origin}/browse`)
  await page.getByRole('alert').filter({ hasText: 'Could not load listings.' }).waitFor()
  fail = false
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await page.getByText('12 items found', { exact: true }).waitFor()
  await page.keyboard.press('Control+Home')
  await page.getByLabel('Search items', { exact: true }).focus()
  await page.keyboard.press('Tab')
  assert.equal(await page.getByLabel('Category', { exact: true }).evaluate((input) => document.activeElement === input), true)
  await page.keyboard.press('Tab')
  assert.equal(await page.getByLabel('Sort by', { exact: true }).evaluate((input) => document.activeElement === input && getComputedStyle(input).outlineStyle !== 'none'), true)
})


test('availability failure and retry remain reachable when the calendar is collapsed', async (t) => {
  const { page, origin } = await fixture(t)
  let fail = true
  await page.route('**/api/listings/1/availability', (route) => fail ? route.fulfill({ status: 503, json: { error: 'Synthetic outage.' } }) : route.continue())
  await page.goto(`${origin}/browse/1`)
  await page.getByRole('alert').filter({ hasText: 'Could not check availability.' }).waitFor()
  assert.equal(await page.locator('.ds-rental-calendar').getAttribute('open'), null)
  fail = false
  await page.getByRole('button', { name: 'Retry availability', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'Could not check availability.' }).waitFor({ state: 'hidden' })
  await page.getByText('Check calendar availability', { exact: true }).click()
  await page.getByRole('heading', { name: 'Item availability', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Next month', exact: true }).isEnabled(), true)
})
