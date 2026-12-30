// Real React and Express with disposable listing data. No provider or database writes.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createTestApp, fixtureToken } from '../../../back-end/test/helpers/app.js'
import { startTestServer } from '../../../back-end/test/helpers/server.js'
import { mockResponse } from '../fixtures.js'

const engines = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const engineName = process.env.DESKTOP_BROWSER || 'chromium'
assert.ok(['chromium', 'firefox'].includes(engineName), 'Choose chromium or firefox with DESKTOP_BROWSER')
const data = mockResponse()
for (const user of data.users) Object.assign(user, { kind: 'demo', authVersion: 0 })
const savedPhoto = 'https://photos.fixture.invalid/retained.webp'
data.listings[0].image = savedPhoto
data.listings.push({ ...data.listings[0], id: 3, title: 'Folding chair', status: 'draft' })
const app = createTestApp({ store: { load: async () => data }, demoLogin: true })
const api = await startTestServer(app)
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="purple"/></svg>'
const photo = { name: 'synthetic.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') }
let vite, browser
try {
  vite = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)),
    server: { host: '127.0.0.1', port: 0, proxy: { '/api': api.baseUrl } } })
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await engines[engineName].launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) })
  for (const width of [1280, 320]) {
    Object.assign(data.listings.find((item) => item.id === 1), { title: 'Desk lamp', image: savedPhoto })
    const context = await browser.newContext({ viewport: { width, height: 720 }, reducedMotion: 'reduce' })
    const page = await context.newPage()
    page.setDefaultTimeout(7000)
    const errors = []
    const writes = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (request) => {
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method()) && new URL(request.url()).pathname.startsWith('/api/listings')) writes.push(request.url())
    })
    await page.route('**/*', (route) => {
      const url = route.request().url()
      if (new URL(url).origin === origin) return route.continue()
      if (url === savedPhoto) return route.fulfill({ contentType: 'image/svg+xml', body: svg })
      return route.abort()
    })
    await page.goto(origin)
    const token = await fixtureToken(app, 'owner-1')
    await page.evaluate((token) => localStorage.setItem('dormshare-session-token', token), token)
    await page.goto(`${origin}/listings`)
    const add = page.getByRole('button', { name: 'Add listing', exact: true })
    const title = page.getByLabel('Item name', { exact: true })
    const selectedPhoto = page.getByRole('img', { name: 'Selected item', exact: true })
    const dialog = page.getByRole('dialog', { name: 'Discard unsaved changes?' })
    const row = (name) => page.locator('.ds-listing-row').filter({ has: page.getByRole('heading', { name, exact: true }) })
    const lampEdit = row('Desk lamp').getByRole('button', { name: 'Edit', exact: true })
    const chairEdit = row('Folding chair').getByRole('button', { name: 'Edit', exact: true })
    const active = (locator) => locator.evaluate((node) => node === document.activeElement)
    const formValues = () => page.locator('.ds-listing-form').evaluate((form) => Object.fromEntries(['title', 'category', 'description', 'price', 'rentalTerms'].map((name) => [name, form.elements.namedItem(name).value])))
    const choosePhoto = () => page.getByLabel('Choose a photo from your device', { exact: true }).setInputFiles(photo)

    await add.click()
    await title.fill('  Unsaved camera tripod  ')
    await page.getByLabel('Category', { exact: true }).selectOption({ index: 1 })
    await page.getByLabel('Description', { exact: true }).fill('Exact notes\nwith a second line.')
    await page.getByLabel('Price per day', { exact: true }).fill('7.25')
    await page.getByLabel('Rental terms', { exact: true }).fill('Return in its case.  ')
    await choosePhoto()
    const newValues = await formValues()
    const newPhoto = await selectedPhoto.getAttribute('src')
    await add.focus()
    await page.keyboard.press('Enter')
    assert.deepEqual(await formValues(), newValues, 'Add listing keeps an existing new draft')
    assert.equal(await selectedPhoto.getAttribute('src'), newPhoto)
    assert.equal(await active(title), true)
    assert.equal(await dialog.count(), 0)

    await lampEdit.focus()
    await page.keyboard.press('Enter')
    await dialog.waitFor()
    assert.equal(await active(dialog.getByRole('button', { name: 'Keep editing', exact: true })), true)
    await page.keyboard.press('Tab')
    assert.equal(await active(dialog.getByRole('button', { name: 'Discard changes', exact: true })), true)
    await page.keyboard.press('Shift+Tab')
    assert.equal(await active(dialog.getByRole('button', { name: 'Keep editing', exact: true })), true)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    assert.equal(await active(lampEdit), true)
    assert.deepEqual(await formValues(), newValues)
    assert.equal(await selectedPhoto.getAttribute('src'), newPhoto)
    await lampEdit.click()
    await dialog.getByRole('button', { name: 'Keep editing', exact: true }).click()
    assert.deepEqual(await formValues(), newValues)
    assert.equal(await selectedPhoto.getAttribute('src'), newPhoto)
    await lampEdit.click()
    await dialog.getByRole('button', { name: 'Discard changes', exact: true }).click()
    assert.equal(await title.inputValue(), 'Desk lamp')
    assert.equal(await selectedPhoto.getAttribute('src'), savedPhoto)
    assert.equal(await active(title), true)

    // A reverted change is clean. An unchanged form switches without a prompt.
    await title.fill('Temporary edit')
    await title.fill('Desk lamp')
    await chairEdit.click()
    assert.equal(await title.inputValue(), 'Folding chair')
    assert.equal(await dialog.count(), 0)
    await lampEdit.click()
    assert.equal(await title.inputValue(), 'Desk lamp')
    assert.equal(await dialog.count(), 0)

    // Replacing a photo is dirty even when all text is unchanged.
    await choosePhoto()
    const replacement = await selectedPhoto.getAttribute('src')
    await chairEdit.click()
    await dialog.getByRole('button', { name: 'Keep editing', exact: true }).click()
    assert.equal(await selectedPhoto.getAttribute('src'), replacement)
    assert.equal(await title.inputValue(), 'Desk lamp')
    await lampEdit.click()
    assert.equal(await dialog.count(), 0, 'Editing the same record keeps its open draft')
    assert.equal(await selectedPhoto.getAttribute('src'), replacement)
    await page.getByRole('button', { name: 'Remove photo', exact: true }).click()
    await add.click()
    await dialog.getByRole('button', { name: 'Keep editing', exact: true }).click()
    assert.equal(await selectedPhoto.count(), 0, 'Keep editing preserves a saved photo removal')
    await add.click()
    await dialog.getByRole('button', { name: 'Discard changes', exact: true }).click()
    assert.equal(await title.inputValue(), '')
    assert.equal(await selectedPhoto.count(), 0)

    // Selecting then removing a photo on an empty new form restores its clean state.
    await choosePhoto()
    await page.getByRole('button', { name: 'Remove photo', exact: true }).click()
    await lampEdit.click()
    assert.equal(await dialog.count(), 0)
    assert.equal(await selectedPhoto.getAttribute('src'), savedPhoto)
    assert.deepEqual(writes, [], 'Draft protection never saves or publishes work')

    await page.getByText('Changes to this published listing go live when you save.', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Save and preview', exact: true }).count(), 0)
    await title.fill('Updated live desk lamp')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await page.getByRole('heading', { name: 'Published listing', exact: true }).waitFor()
    await page.getByRole('status').filter({ hasText: 'Changes saved. This listing is live.' }).waitFor()
    assert.equal(await page.getByRole('heading', { name: 'Listing preview', exact: true }).count(), 0)
    assert.equal(data.listings.find((item) => item.id === 1).title, 'Updated live desk lamp')
    assert.equal(data.listings.find((item) => item.id === 1).status, 'published')
    assert.equal(writes.length, 1)
    await page.getByRole('link', { name: 'View live listing', exact: true }).click()
    await page.waitForURL('**/browse/1')
    await page.getByRole('heading', { name: 'Updated live desk lamp', exact: true, level: 1 }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`PASS ${width}px: exact draft/photo preservation, explicit discard, clean switching, keyboard dialog and live published saves`)
  }
} finally {
  await browser?.close()
  await vite?.close()
  await api.close()
}
