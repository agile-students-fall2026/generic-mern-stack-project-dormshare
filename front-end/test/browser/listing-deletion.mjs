// Real React and Express with isolated synthetic listings and rental history.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createTestApp, fixtureToken } from '../../../back-end/test/helpers/app.js'
import { startTestServer } from '../../../back-end/test/helpers/server.js'
import { mockResponse } from '../fixtures.js'

const engines = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const engineName = process.env.DESKTOP_BROWSER || 'chromium'
assert.ok(['chromium', 'firefox'].includes(engineName))
let data, vite, browser
const app = createTestApp({ store: { load: async () => data }, demoLogin: true })
const api = await startTestServer(app)
try {
  vite = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)),
    server: { host: '127.0.0.1', port: 0, proxy: { '/api': api.baseUrl } } })
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await engines[engineName].launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) })
  for (const width of [1280, 320]) {
    data = mockResponse()
    for (const user of data.users) Object.assign(user, { kind: 'demo', authVersion: 0 })
    data.listings.push({ ...data.listings[0], id: 3, title: 'Folding chair', status: 'draft' },
      { ...data.listings[0], id: 4, title: 'Camera', status: 'paused' })
    const context = await browser.newContext({ viewport: { width, height: 720 }, reducedMotion: 'reduce' })
    const page = await context.newPage()
    page.setDefaultTimeout(7000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.goto(origin)
    await page.evaluate((token) => localStorage.setItem('dormshare-session-token', token), await fixtureToken(app, 'owner-1'))
    await page.goto(`${origin}/listings`)
    const row = (name) => page.locator('.ds-listing-row').filter({ has: page.getByRole('heading', { name, exact: true }) })
    const remove = (name) => row(name).getByRole('button', { name: 'Delete', exact: true })
    const dialog = page.getByRole('dialog')
    const confirm = () => dialog.getByRole('button', { name: 'Delete permanently', exact: true })
    const cancel = () => dialog.getByRole('button', { name: 'Cancel', exact: true })
    const title = page.getByLabel('Item name', { exact: true })
    const active = (locator) => locator.evaluate((node) => node === document.activeElement)
    await row('Desk lamp').getByRole('button', { name: 'Edit', exact: true }).click()
    await title.fill('Unsaved lamp title')
    await page.getByLabel('Choose a photo from your device', { exact: true }).setInputFiles({
      name: 'synthetic.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
    })
    const selectedPhoto = page.getByRole('img', { name: 'Selected item', exact: true })
    const unsavedPhoto = await selectedPhoto.getAttribute('src')
    await row('Folding chair').getByRole('button', { name: 'Preview', exact: true }).click()

    // Native dialog focus, keyboard cancellation and unrelated unsaved work.
    await remove('Folding chair').focus()
    await page.keyboard.press('Enter')
    await dialog.waitFor()
    assert.equal(await dialog.getAttribute('aria-labelledby'), 'listing-delete-heading')
    assert.equal(await active(cancel()), true)
    await page.keyboard.press('Tab')
    assert.equal(await active(confirm()), true)
    await page.keyboard.press('Shift+Tab')
    assert.equal(await active(cancel()), true)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    assert.equal(await active(remove('Folding chair')), true)
    assert.equal(await title.inputValue(), 'Unsaved lamp title')
    assert.equal(await selectedPhoto.getAttribute('src'), unsavedPhoto)
    assert.equal(await page.getByRole('heading', { name: 'Listing preview', exact: true }).count(), 1)
    assert.ok(data.listings.some((item) => item.id === 3))

    // A server failure leaves the dialog and all editing work intact.
    await page.route('**/api/listings/3', (route) => route.request().method() === 'DELETE'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Synthetic deletion failure. Try again.' }) }) : route.continue())
    await remove('Folding chair').click()
    await confirm().click()
    await dialog.getByRole('alert').getByText('Synthetic deletion failure. Try again.').waitFor()
    assert.equal(await title.inputValue(), 'Unsaved lamp title')
    assert.equal(await selectedPhoto.getAttribute('src'), unsavedPhoto)
    assert.equal(await page.getByRole('heading', { name: 'Listing preview', exact: true }).count(), 1)
    assert.ok(data.listings.some((item) => item.id === 3))
    await cancel().click()
    await page.unroute('**/api/listings/3')

    // A pending delete cannot be submitted twice or closed with Escape.
    let release, entered
    const held = new Promise((resolve) => { release = resolve })
    const started = new Promise((resolve) => { entered = resolve })
    let deletes = 0
    await page.route('**/api/listings/3', async (route) => {
      if (route.request().method() !== 'DELETE') return route.continue()
      deletes += 1
      entered()
      await held
      await route.continue()
    })
    await remove('Folding chair').click()
    await confirm().click()
    await started
    assert.equal(await dialog.getByRole('button', { name: 'Deleting...', exact: true }).isDisabled(), true)
    assert.equal(await cancel().isDisabled(), true)
    await page.keyboard.press('Escape')
    assert.equal(await dialog.count(), 1)
    release()
    await row('Folding chair').waitFor({ state: 'detached' })
    await dialog.waitFor({ state: 'detached' })
    assert.equal(deletes, 1)
    assert.equal(await title.inputValue(), 'Unsaved lamp title')
    assert.equal(await active(remove('Desk lamp')), true)
    await page.getByRole('status').getByText(/Folding chair was permanently deleted/).waitFor()
    assert.equal(data.listings.some((item) => item.id === 3), false)
    assert.equal(await selectedPhoto.getAttribute('src'), unsavedPhoto)
    assert.equal(await page.locator('.ds-listing-preview').count(), 0)

    // Real unresolved rentals produce a useful 409 and preserve the edited item.
    await remove('Desk lamp').click()
    await confirm().click()
    await dialog.getByRole('alert').getByText(/Resolve all rental requests and ongoing rentals/).waitFor()
    assert.equal(await title.inputValue(), 'Unsaved lamp title')
    await cancel().click()
    assert.ok(data.listings.some((item) => item.id === 1))

    // Deleting the edited item closes only that form.
    await row('Camera').getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByRole('dialog', { name: 'Discard unsaved changes?' }).getByRole('button', { name: 'Discard changes', exact: true }).click()
    await title.fill('Unsaved camera title')
    await remove('Camera').click()
    await cancel().click()
    assert.equal(await title.inputValue(), 'Unsaved camera title')
    await remove('Camera').click()
    await confirm().click()
    await row('Camera').waitFor({ state: 'detached' })
    assert.equal(await page.locator('.ds-listing-form').count(), 0)

    // Last-row removal has useful focus and leaves history and chat navigation.
    for (const rental of data.rentals.filter((item) => item.listingId === 1)) {
      if (!['completed', 'declined', 'cancelled'].includes(rental.status)) rental.status = 'cancelled'
    }
    await remove('Desk lamp').click()
    await confirm().click()
    await page.getByRole('heading', { name: 'Your listings start here' }).waitFor()
    assert.equal(await active(page.getByRole('button', { name: 'Add listing', exact: true })), true)
    await page.goto(`${origin}/owner-dashboard`)
    await page.getByText('Listing deleted', { exact: true }).first().waitFor()
    assert.ok(await page.getByRole('heading', { name: 'Desk lamp', exact: true }).count())
    await page.goto(`${origin}/bookings/106`)
    await page.getByRole('heading', { name: 'Desk lamp', exact: true }).waitFor()
    await page.getByText('Listing deleted. Your rental record is still available.').waitFor()
    await page.getByRole('link', { name: 'Open chat history', exact: true }).click()
    await page.waitForURL(/\/inbox/)
    assert.equal(await page.locator('body').evaluate((body) => body.scrollWidth > window.innerWidth), false)
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`${engineName} listing deletion passed at ${width}px`)
  }
} finally {
  await browser?.close()
  await vite?.close()
  await api.close()
}
