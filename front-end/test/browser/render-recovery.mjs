// Inject a render failure only in this local fixture build, never in the app.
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
const app = createTestApp({ store: { load: async () => data }, demoLogin: true })
const server = await startTestServer(app)
let vite, browser
try {
  vite = await createServer({
    root: fileURLToPath(new URL('../../', import.meta.url)),
    plugins: [{
      name: 'test-render-failure',
      enforce: 'pre',
      transform(source, id) {
        if (!id.endsWith('/src/main.jsx')) return
        assert.ok(source.includes('<App />'), 'fixture must exercise the real app boundary')
        return source.replace('<App />', '<RenderFailureProbe /><App />') + `
          function RenderFailureProbe() {
            if (sessionStorage.getItem('test-render-failure') === 'fail') {
              throw new Error('SYNTHETIC_RENDER_FAILURE private@example.test');
            }
            return null;
          }
        `
      },
    }],
    server: { host: '127.0.0.1', port: 0, proxy: { '/api': server.baseUrl } },
  })
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await engines[engine].launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) })
  const token = await fixtureToken(app, 'owner-1')
  for (const viewport of [{ width: 1280, height: 720 }, { width: 320, height: 500 }]) {
    const context = await browser.newContext({ viewport })
    await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const page = await context.newPage()
    page.setDefaultTimeout(7000)
    const errors = []
    page.on('pageerror', (error) => { if (!error.message.includes('SYNTHETIC_RENDER_FAILURE')) errors.push(error.message) })
    await page.goto(`${origin}/browse`)
    await page.locator('.ds-listing-card').first().waitFor()
    await page.evaluate((token) => {
      localStorage.setItem('dormshare-session-token', token)
      sessionStorage.setItem('test-render-failure', 'fail')
    }, token)
    for (const recovery of ['reload', 'browse']) {
      await page.goto(`${origin}/browse?search=projector`)
      const heading = page.getByRole('heading', { name: 'This page could not be displayed', exact: true })
      await heading.waitFor()
      assert.equal(await page.title(), 'Page error | DormShare')
      assert.equal(await heading.evaluate((node) => document.activeElement === node), true, 'failure heading receives focus')
      assert.equal(await page.getByRole('main').count(), 1)
      const text = await page.locator('body').innerText()
      assert.equal(text.includes('private@example.test') || text.includes('SYNTHETIC_RENDER_FAILURE'), false, 'failure details stay out of the rendered UI')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      assert.equal(await page.evaluate(() => localStorage.getItem('dormshare-session-token')), token, 'render failure does not clear the session')
      await page.evaluate(() => sessionStorage.removeItem('test-render-failure'))
      const target = recovery === 'reload'
        ? page.getByRole('button', { name: 'Reload page', exact: true })
        : page.getByRole('link', { name: 'Browse items', exact: true })
      await target.focus()
      await page.keyboard.press('Enter')
      await page.locator('.ds-listing-card').first().waitFor()
      assert.equal(new URL(page.url()).pathname, '/browse')
      assert.equal(new URL(page.url()).search, recovery === 'reload' ? '?search=projector' : '')
      await page.evaluate(() => sessionStorage.setItem('test-render-failure', 'fail'))
    }
    assert.deepEqual(errors, [], 'no unexpected runtime errors')
    await context.close()
  }
  console.log(`PASS: ${engine} render failure, safe fallback, keyboard focus, retained session, reload and marketplace recovery at desktop and mobile widths`)
} finally {
  await browser?.close()
  await vite?.close()
  await server.close()
}
