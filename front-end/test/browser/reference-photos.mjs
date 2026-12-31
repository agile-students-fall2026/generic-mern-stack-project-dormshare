import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer, loadConfigFromFile } from 'vite'
import { createTestApp } from '../../../back-end/test/helpers/app.js'
import { startTestServer } from '../../../back-end/test/helpers/server.js'
import { mockResponse } from '../fixtures.js'
import { referencePhotoRedirects } from '../../../shared/referencePhotoRedirects.mjs'

const referencePhotos = JSON.parse(await readFile(new URL('../../src/data/reference-photos.json', import.meta.url), 'utf8'))
assert.ok(referencePhotos.length > 0, 'Reference-photo checks require the curated manifest')
const creditedPhotos = [...referencePhotos, ...Object.entries(referencePhotoRedirects).map(([image, target]) => ({
  ...referencePhotos.find((photo) => photo.image === target), image,
}))]
const engines = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const engine = process.env.DESKTOP_BROWSER || 'chromium'
const data = mockResponse()
const template = data.listings[0]
const uploadedPhoto = '/uploads/listings/0123456789abcdef0123456789abcdef.webp'
const otherImages = [uploadedPhoto, '/listing-images/placeholder.png', `${referencePhotos[0].image}?copy=1`, `${Object.keys(referencePhotoRedirects)[0]}?copy=1`, `${Object.keys(referencePhotoRedirects)[0]}.webp`]
data.listings = [...creditedPhotos.map((photo) => photo.image), ...otherImages].map((image, index) => ({
  ...template, id: index + 1, title: `Photo test item ${index + 1}`, image,
  sourceUrl: 'https://untrusted.fixture.invalid/source',
}))
const app = createTestApp({ store: { load: async () => data } })
const server = await startTestServer(app)
const errors = []
const escapedRequests = []
let vite, browser

try {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const { config } = await loadConfigFromFile({ command: 'serve', mode: 'test' }, fileURLToPath(new URL('../../vite.config.js', import.meta.url)), root)
  // Keep the normal proxy keys and override only targets for this isolated API.
  const proxy = Object.fromEntries(Object.entries(config.server.proxy).map(([path, options]) => [
    path, typeof options === 'string' ? server.baseUrl : { ...options, target: server.baseUrl },
  ]))
  vite = await createServer({
    root,
    server: { host: '127.0.0.1', port: 0, proxy },
  })
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  for (const [legacy, canonical] of Object.entries(referencePhotoRedirects)) {
    const redirect = await fetch(`${origin}${legacy}`, { redirect: 'manual' })
    assert.equal(redirect.status, 302, `${legacy} redirects through the normal Vite config`)
    assert.equal(redirect.headers.get('location'), canonical)
    assert.equal(redirect.headers.get('cache-control'), 'no-cache')
    const head = await fetch(`${origin}${legacy}`, { method: 'HEAD', redirect: 'manual' })
    assert.equal(head.status, 302)
    assert.equal(head.headers.get('location'), canonical)
    assert.equal(head.headers.get('cache-control'), 'no-cache')
    assert.equal(await head.text(), '')
    const response = await fetch(`${origin}${canonical}`)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /^image\/webp\b/)
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(bytes.subarray(0, 4).toString(), 'RIFF')
    assert.equal(bytes.subarray(8, 12).toString(), 'WEBP')
  }
  console.log(`Normal Vite config: ${Object.keys(referencePhotoRedirects).length} legacy redirects and canonical WebP responses passed`)
  browser = await engines[engine].launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) })

  for (const viewport of [{ width: 1280, height: 720 }, { width: 320, height: 720 }]) {
    const context = await browser.newContext({ viewport })
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.origin === origin) return route.continue()
      escapedRequests.push(url.href)
      return route.abort()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(7000)
    page.on('pageerror', (error) => errors.push(error.message))
    const assertFits = async () => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Photo credit does not cause horizontal overflow')
    }

    await page.goto(`${origin}/browse`)
    await page.locator('.ds-listing-card').first().waitFor()
    assert.equal(await page.locator('.ds-reference-photo-badge').count(), creditedPhotos.length)
    for (const [index] of creditedPhotos.entries()) {
      const card = page.locator('.ds-listing-card').filter({ has: page.getByRole('heading', { name: `Photo test item ${index + 1}`, exact: true }) })
      const badge = card.locator('.ds-reference-photo-badge')
      assert.equal(await badge.count(), 1)
      assert.match(await badge.textContent(), /It does not show the owner's exact item or condition/)
      assert.ok(Number.parseFloat(await badge.evaluate((node) => getComputedStyle(node).fontSize)) >= 12)
    }
    for (const [index] of otherImages.entries()) {
      const card = page.locator('.ds-listing-card').filter({ has: page.getByRole('heading', { name: `Photo test item ${creditedPhotos.length + index + 1}`, exact: true }) })
      assert.equal(await card.locator('.ds-reference-photo-badge').count(), 0, 'Uploads, placeholders and look-alike paths have no reference badge')
    }
    await assertFits()

    for (const [index, photo] of creditedPhotos.entries()) {
      await page.goto(`${origin}/browse/${index + 1}`)
      await page.getByRole('heading', { name: `Photo test item ${index + 1}`, exact: true }).waitFor()
      const image = page.locator('.ds-item-image img')
      await image.evaluate((node) => node.decode())
      assert.equal(await image.getAttribute('src'), photo.image, 'The credited reference or exact legacy asset decodes without a placeholder fallback')
      const credit = page.locator('.ds-reference-photo-credit')
      assert.match(await credit.textContent(), /Reference photo/)
      assert.match(await credit.textContent(), /Resized for display\./)
      assert.match(await credit.textContent(), /It does not show the owner's exact item or condition/)
      assert.match(await credit.textContent(), /Confirm the model, condition and included accessories with the owner\./)
      assert.equal(await credit.getByRole('link', { name: photo.author, exact: true }).getAttribute('href'), photo.sourceUrl)
      if (photo.licenseUrl) {
        assert.equal(await credit.getByRole('link', { name: photo.license, exact: true }).getAttribute('href'), photo.licenseUrl)
      } else {
        assert.equal(await credit.getByRole('link').count(), 1, 'A credit with no license URL has only its source link')
        assert.ok((await credit.textContent()).includes(photo.license))
      }
      assert.equal(await page.locator('a[href*="untrusted.fixture.invalid"]').count(), 0, 'Listing fields cannot supply credit links')
      await assertFits()
    }

    for (const [index] of otherImages.entries()) {
      const id = creditedPhotos.length + index + 1
      await page.goto(`${origin}/browse/${id}`)
      await page.getByRole('heading', { name: `Photo test item ${id}`, exact: true }).waitFor()
      assert.equal(await page.locator('.ds-reference-photo-credit').count(), 0)
    }

    const originalImage = data.listings[0].image
    data.listings[0].image = uploadedPhoto
    await page.goto(`${origin}/browse/1`)
    await page.getByRole('heading', { name: 'Photo test item 1', exact: true }).waitFor()
    assert.equal(await page.locator('.ds-reference-photo-credit').count(), 0, 'An owner replacement removes the reference credit')
    data.listings[0].image = originalImage
    await context.close()
    console.log(`${engine} ${viewport.width}px: exact reference-photo badges, credits and replacement checks passed`)
  }

  assert.deepEqual(errors, [], 'No browser errors')
  assert.deepEqual(escapedRequests, [], 'No requests leave local fixtures')
} finally {
  await browser?.close()
  await vite?.close()
  await server.close()
}
