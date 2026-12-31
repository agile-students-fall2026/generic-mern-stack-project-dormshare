import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createTestApp } from '../../../back-end/test/helpers/app.js'
import { startTestServer } from '../../../back-end/test/helpers/server.js'
import { mockResponse } from '../fixtures.js'

const referencePhotos = JSON.parse(await readFile(new URL('../../src/data/reference-photos.json', import.meta.url), 'utf8'))
// Names, categories and prices match the public catalog. All descriptions,
// accounts and rental terms below are synthetic portfolio examples.
const catalog = [
  [13, 'owala bottle', 'Appliances', 3, 'reference-owala-freesip-', 'Reusable Owala bottle for campus days and weekend outings.'],
  [12, 'Xbox', 'Electronics', 10, 'reference-xbox-series-x-', 'An Xbox console for game nights. Confirm the model and included controllers with the owner.'],
  [11, 'PS5', 'Electronics', 10, 'reference-playstation-5-', 'PlayStation console for an evening with friends. Ask which games and accessories are included.'],
  [10, 'Magsafe powerbank', 'Electronics', 2, 'reference-magnetic-powerbank-', 'Magnetic power bank for compatible phones. Check charging compatibility with the owner.'],
  [9, 'monopoly', 'Appliances', 2, 'reference-monopoly-board-', 'A Monopoly board game for your next game night. Confirm the set contents before pickup.'],
  [8, 'Umbrella', 'Appliances', 4, 'reference-clear-umbrella-', 'A clear umbrella for rainy walks around campus. Arrange pickup before heading out.'],
  [7, 'Ipad', 'Electronics', 12, 'reference-ipad-pro-', 'An iPad for reading, notes and presentations. Confirm the model and available accessories.'],
  [6, 'Pot', 'Appliances', 3, 'reference-stainless-steamer-', 'A cooking pot for shared meals. Ask the owner about capacity and stove compatibility.'],
  [5, 'uno card set', 'Study supplies', 3, 'reference-uno-cards-', 'An UNO card set for a study break or a casual game night.'],
  [4, 'Wallet', 'Appliances', 5, 'reference-leather-wallet-', 'A wallet for cards and everyday essentials. Confirm the size and condition with the owner.'],
  [3, 'Mouse', 'Electronics', 1, 'reference-black-computer-mouse-', 'A computer mouse for a study setup. Check the connection type before borrowing.'],
]
const data = mockResponse()
data.users = [
  { id: 'portfolio-alex', name: 'Alex Morgan', kind: 'demo', authVersion: 0 },
  { id: 'portfolio-jamie', name: 'Jamie Chen', kind: 'demo', authVersion: 0 },
]
data.listings = catalog.map(([id, title, category, price, imagePrefix, description], index) => {
  const matches = referencePhotos.filter((photo) => photo.image.startsWith(`/listing-images/${imagePrefix}`))
  assert.equal(matches.length, 1, `One curated reference photo must match ${title}`)
  return {
    id, title, category, price, description, image: matches[0].image,
    ownerId: data.users[index % data.users.length].id,
    rentalTerms: 'Return the item clean and complete. Confirm pickup, return and included accessories with the owner.',
    status: 'published',
  }
})
for (const collection of ['rentals', 'conversations', 'reviews', 'quickBorrowRequests', 'itemRequests']) data[collection] = []
const app = createTestApp({ store: { load: async () => data } })
const server = await startTestServer(app)
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const screenshotDir = process.env.SCREENSHOT_DIR || fileURLToPath(new URL('../../../docs/screenshots/', import.meta.url))
const errors = []
const escapedRequests = []
let vite, browser

try {
  await mkdir(screenshotDir, { recursive: true })
  vite = await createServer({
    root: fileURLToPath(new URL('../../', import.meta.url)),
    server: { host: '127.0.0.1', port: 0, proxy: { '/api': server.baseUrl, '/uploads': server.baseUrl } },
  })
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) })
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'UTC', deviceScaleFactor: 1 })
    await context.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      escapedRequests.push(route.request().url())
      return route.abort()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', (error) => errors.push(error.message))
    const readyToCapture = async () => {
      await page.evaluate(async () => {
        await document.fonts.ready
        // Load every catalog image before the full-page capture, including
        // cards that begin outside the viewport.
        const images = [...document.querySelectorAll('main img')]
        images.forEach((image) => { image.loading = 'eager' })
        await Promise.all(images.map((image) => image.decode()))
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Screenshot has no horizontal overflow')
    }

    await page.goto(`${origin}/browse`)
    await page.getByText('11 items found', { exact: true }).waitFor()
    assert.equal(await page.locator('.ds-reference-photo-badge').count(), 11)
    await readyToCapture()
    await page.screenshot({ path: `${screenshotDir}/marketplace-${viewport.width === 1440 ? 'desktop' : 'mobile'}.png`, fullPage: viewport.width === 1440, animations: 'disabled' })

    if (viewport.width === 1440) {
      await page.goto(`${origin}/browse/12`)
      await page.getByRole('heading', { name: 'Xbox', exact: true }).waitFor()
      await page.getByText('No reviews yet', { exact: true }).waitFor()
      await page.getByText('Checking available dates...', { exact: true }).waitFor({ state: 'hidden' })
      assert.ok((await page.locator('.ds-item-owner').innerText()).includes('Jamie Chen'), 'The detail screenshot uses a synthetic member')
      assert.match(await page.locator('.ds-reference-photo-credit').innerText(), /Resized for display/)
      await readyToCapture()
      await page.screenshot({ path: `${screenshotDir}/listing-desktop.png`, fullPage: true, animations: 'disabled' })
    }
    await context.close()
  }
  assert.deepEqual(errors, [], 'No React errors during portfolio captures')
  assert.deepEqual(escapedRequests, [], 'Screenshot data and images stay local')
  console.log(`Refreshed marketplace-desktop.png, marketplace-mobile.png and listing-desktop.png in ${screenshotDir}`)
} finally {
  await browser?.close()
  await vite?.close()
  await server.close()
}
