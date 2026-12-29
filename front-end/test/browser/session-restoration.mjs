import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createTestApp } from '../../../back-end/test/helpers/app.js'
import { startTestServer } from '../../../back-end/test/helpers/server.js'
import { createTokenService } from '../../../back-end/services/tokens.js'
import { mockResponse } from '../fixtures.js'

// Optional browser regression. See front-end/README.md for execution.
const playwright = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browserType = process.env.BROWSER || 'chromium'
const root = fileURLToPath(new URL('../../', import.meta.url))
const tokenKey = 'dormshare-session-token'
let now = Date.now()
const data = mockResponse()
const app = createTestApp({
  store: { load: async () => data }, demoLogin: true,
  tokens: createTokenService({ secret: 'Synthetic browser session signing secret 203', now: () => now }),
})
const backend = await startTestServer(app)
let vite
let browser
let passed = 0

async function request(path, body, token, method = 'POST') {
  const response = await fetch(`${backend.baseUrl}/api${path}`, {
    method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  })
  assert.ok(response.ok, `Fixture setup failed (${response.status})`)
  return response.status === 204 ? null : response.json()
}

try {
  const account = await request('/auth/signup', { fullName: 'Session student', email: 'session-browser@nyu.edu', password: 'Synthetic session password 203' })
  await request('/auth/verify', { email: account.user.email, code: app.locals.verificationMessages.filter((message) => message.to === account.user.email).at(-1).code })
  vite = await createServer({ root, server: { host: '127.0.0.1', port: 0, proxy: { '/api': backend.baseUrl } } })
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await playwright[browserType].launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) })

  async function scenario(name, run) {
    if (process.env.SESSION_SCENARIO && !name.includes(process.env.SESSION_SCENARIO)) return
    const context = await browser.newContext()
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    try {
      await run(page)
      assert.deepEqual(errors, [])
      passed += 1
      console.log(`PASS ${browserType}: ${name}`)
    } finally { await context.close() }
  }

  const navigate = (page, path) => page.evaluate((path) => {
    history.pushState({}, '', path)
    dispatchEvent(new PopStateEvent('popstate'))
  }, path)
  async function demo(page, id = 'owner-1') {
    await navigate(page, '/login')
    await page.getByLabel('Sample user', { exact: true }).selectOption(id)
    await page.getByRole('button', { name: 'Sign in to demo', exact: true }).click()
    await page.waitForURL('**/browse')
    await page.getByRole('heading', { name: 'Listings', exact: true }).waitFor()
  }
  // Signed-in visitors are sent away from /login, so sign out before using another account.
  async function switchAccount(page, id) {
    await page.locator('.ds-navbar-signout').click()
    await page.waitForURL(`${origin}/`)
    await demo(page, id)
  }
  const state = (page) => page.evaluate(async () => {
    const cache = await import('/src/services/mockDataService.js')
    return { id: cache.CURRENT_USER_ID, rentals: cache.getRentals(), chats: cache.getConversations() }
  })

  await scenario('profile refresh restores a validated session under StrictMode', async (page) => {
    await page.goto(`${origin}/login`)
    await demo(page)
    await navigate(page, '/profile')
    await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor()
    await page.reload()
    await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor({ timeout: 5000 })
    assert.equal(new URL(page.url()).pathname, '/profile')
    assert.equal((await state(page)).id, 'owner-1')
    assert.ok(await page.evaluate((key) => localStorage.getItem(key), tokenKey))
    await page.locator('main').getByRole('button', { name: 'Sign out', exact: true }).click()
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), tokenKey), null)
    assert.deepEqual((await state(page)).rentals, [])
  })

  await scenario('a signed-in visitor skips the landing, login and signup pages and keeps the nav bar (#307)', async (page) => {
    await page.goto(`${origin}/login`)
    await demo(page)
    for (const path of ['/', '/login', '/signup']) {
      await page.goto(`${origin}${path}`)
      await page.waitForURL('**/browse')
      await page.getByRole('navigation', { name: 'Desktop navigation' }).waitFor({ state: 'attached' })
    }
  })

  await scenario('sign-in returns to the protected page that was requested, with query and hash (#307)', async (page) => {
    await page.goto(`${origin}/inbox?source=review#latest`)
    await page.waitForURL('**/login')
    await page.getByLabel('Sample user', { exact: true }).selectOption('owner-1')
    await page.getByRole('button', { name: 'Sign in to demo', exact: true }).click()
    await page.waitForFunction(() => location.pathname === '/inbox' && location.search === '?source=review' && location.hash === '#latest')
  })

  await scenario('the header stays neutral while a stored session is being restored (#307)', async (page) => {
    await page.goto(`${origin}/login`)
    await demo(page)
    let release
    const held = new Promise((resolve) => { release = resolve })
    await page.route('**/api/users/me', async (route) => { await held; await route.continue() })
    await page.goto(`${origin}/profile`)
    await page.getByText('Restoring your session...').waitFor()
    assert.equal(await page.getByRole('link', { name: 'DormShare', exact: true }).count(), 0)
    assert.equal(await page.getByRole('navigation', { name: 'Desktop navigation' }).count(), 0)
    release()
    await page.getByRole('navigation', { name: 'Desktop navigation' }).waitFor({ state: 'attached' })
    assert.equal(await page.getByRole('link', { name: 'DormShare', exact: true }).getAttribute('href'), '/browse')
  })

  await scenario('anonymous browsing avoids saved-item requests and private routes require sign-in', async (page) => {
    const saved = []
    page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/saved-items') saved.push(request.url()) })
    await page.goto(`${origin}/browse/1`)
    await page.getByRole('heading', { name: 'Desk lamp', exact: true }).waitFor()
    await page.getByRole('link', { name: 'Sign in to save', exact: true }).waitFor()
    assert.deepEqual(saved, [])
    await page.goto(`${origin}/renter-dashboard`)
    await page.waitForURL('**/login')
  })

  await scenario('private pages redirect anonymous visitors before bootstrap even if it is unavailable', async (page) => {
    let bootstraps = 0
    await page.route('**/api/mock-data', (route) => {
      bootstraps += 1
      return route.fulfill({ status: 503, json: { error: 'Unavailable.' } })
    })
    await page.goto(`${origin}/profile`)
    await page.waitForURL('**/login', { timeout: 5000 })
    assert.equal(bootstraps, 0)
  })

  await scenario('failed restoration retains storage, supports retry and leaves recovery reachable', async (page) => {
    await page.goto(`${origin}/login`)
    await demo(page)
    const token = await page.evaluate((key) => localStorage.getItem(key), tokenKey)
    let failing = true
    await page.route('**/api/users/me', (route) => failing ? route.fulfill({ status: 503, json: { error: 'Unavailable.' } }) : route.continue())
    await page.goto(`${origin}/profile`)
    await page.getByRole('button', { name: 'Try again', exact: true }).waitFor()
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), tokenKey), token)
    assert.equal((await state(page)).id, null)
    await navigate(page, '/forgot-password')
    await page.getByRole('heading', { name: 'Forgot your password?', exact: true }).waitFor()
    await navigate(page, '/profile')
    failing = false
    await page.getByRole('button', { name: 'Try again', exact: true }).click()
    await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor()
    assert.equal((await state(page)).id, 'owner-1')
  })

  await scenario('slow restoration blocks bootstrap and preserves public recovery navigation', async (page) => {
    await page.goto(`${origin}/login`)
    await demo(page)
    const release = Promise.withResolvers()
    let bootstraps = 0
    page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/mock-data') bootstraps += 1 })
    await page.route('**/api/users/me', async (route) => { await release.promise; await route.continue() })
    try {
      await page.goto(`${origin}/profile`)
      await page.getByRole('status').filter({ hasText: 'Restoring your session' }).waitFor()
      assert.equal((await state(page)).id, null)
      assert.equal(bootstraps, 0)
      await navigate(page, '/forgot-password')
      await page.getByRole('heading', { name: 'Forgot your password?', exact: true }).waitFor()
      release.resolve()
      await navigate(page, '/profile')
      await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor()
    } finally { release.resolve() }
  })

  await scenario('signed-out continuation clears a retained token after a connection failure', async (page) => {
    await page.goto(`${origin}/login`)
    await demo(page)
    await page.route('**/api/users/me', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable.' } }))
    await page.goto(`${origin}/profile`)
    await page.getByRole('button', { name: 'Continue signed out', exact: true }).click()
    await page.waitForURL('**/login')
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), tokenKey), null)
    assert.equal((await state(page)).id, null)
  })

  await scenario('a rejected active token clears identity, caches and storage', async (page) => {
    await page.goto(`${origin}/login`)
    await demo(page)
    await page.route('**/api/saved-items', (route) => route.fulfill({ status: 401, json: { error: 'Expired.' } }))
    await navigate(page, '/profile')
    await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor()
    await navigate(page, '/browse/2')
    const rejected = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/saved-items' && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'Save item: Projector', exact: true }).click()
    assert.equal((await rejected).status(), 401)
    await page.waitForFunction(async () => (await import('/src/services/mockDataService.js')).CURRENT_USER_ID === null)
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), tokenKey), null)
    assert.deepEqual((await state(page)).rentals, [])
    assert.deepEqual((await state(page)).chats, [])
  })

  await scenario('expired stored JWT cannot reopen a private page', async (page) => {
    await page.goto(`${origin}/login`)
    await demo(page)
    now += 3 * 24 * 3600 * 1000 + 1
    try {
      await page.goto(`${origin}/profile`)
      await page.waitForURL('**/login')
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), tokenKey), null)
      assert.equal((await state(page)).id, null)
    } finally { now = Date.now() }
  })

  await scenario('a revoked JWT and malformed stored token are rejected during refresh', async (page) => {
    await page.goto(`${origin}/login`)
    await demo(page)
    const owner = data.users.find((user) => user.id === 'owner-1')
    owner.authVersion = (owner.authVersion ?? 0) + 1
    await page.goto(`${origin}/profile`)
    await page.waitForURL('**/login')
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), tokenKey), null)
    await page.evaluate((key) => localStorage.setItem(key, 'not-a-valid-jwt'), tokenKey)
    await page.goto(`${origin}/profile`)
    await page.waitForURL('**/login')
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), tokenKey), null)
  })

  await scenario('registered sign-in and direct setup refresh preserve profile navigation', async (page) => {
    await page.goto(`${origin}/login`)
    await page.getByLabel('Email', { exact: true }).fill(account.user.email)
    await page.getByLabel('Password', { exact: true }).fill('Synthetic session password 203')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL('**/setup-profile')
    // Finish background account reads before testing a full document reload.
    await page.waitForLoadState('networkidle')
    await page.reload()
    await page.getByRole('heading', { name: 'Set up your profile', exact: true }).waitFor()
    await page.getByLabel('Display name', { exact: true }).fill('Session student')
    await page.getByLabel('Campus area', { exact: true }).fill('Washington Square')
    await page.getByRole('button', { name: 'Save profile', exact: true }).click()
    await page.waitForURL('**/browse')
    await page.getByRole('heading', { name: 'Listings', exact: true }).waitFor()
    await page.waitForLoadState('networkidle')
    await page.goto(`${origin}/profile`)
    await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor()
    assert.equal((await state(page)).id, account.user.id)
    await page.getByText('Washington Square', { exact: true }).waitFor()
  })

  for (const method of ['POST', 'DELETE']) {
    await scenario(`pending ${method === 'POST' ? 'save' : 'unsave'} stays current when navigating to borrowing activity`, async (page) => {
      const owner = await request('/auth/demo-login', { userId: 'owner-1' })
      await request('/saved-items', { listingId: 2 }, owner.token, method === 'POST' ? 'DELETE' : 'POST')
      await page.goto(`${origin}/login`)
      await demo(page)
      await navigate(page, '/browse/2')
      const started = Promise.withResolvers()
      const release = Promise.withResolvers()
      await page.route('**/api/saved-items', async (route) => {
        if (route.request().method() !== method) return route.continue()
        started.resolve()
        await release.promise
        await route.continue()
      })
      const response = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/saved-items' && response.request().method() === method)
      try {
        await page.getByRole('button', { name: `${method === 'POST' ? 'Save' : 'Unsave'} item: Projector`, exact: true }).click()
        await started.promise
        await navigate(page, '/profile')
        await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor()
        await navigate(page, '/community-rules')
        await page.getByRole('heading', { name: 'Sharing with the community', exact: true }).waitFor()
        await navigate(page, '/renter-dashboard')
        await page.getByRole('heading', { name: 'Borrowing', exact: true }).waitFor()
        // Wait until the arriving route has settled its initial saved-item read.
        await page.getByRole('status').filter({ hasText: 'Loading saved items' }).waitFor({ state: 'hidden' })
        release.resolve()
        assert.ok((await response).ok())
        if (method === 'POST') {
          await page.getByRole('button', { name: 'Unsave Projector', exact: true }).waitFor({ timeout: 5000 })
        } else {
          await page.getByRole('heading', { name: 'No saved items yet', exact: true }).waitFor({ timeout: 5000 })
        }
      } finally { release.resolve() }
    })
  }

  await scenario('a late save from the previous account cannot populate the next saved list', async (page) => {
    await page.goto(`${origin}/login`)
    await demo(page)
    await navigate(page, '/browse/2')
    const started = Promise.withResolvers()
    const release = Promise.withResolvers()
    const finished = Promise.withResolvers()
    await page.route('**/api/saved-items', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const response = await route.fetch()
      started.resolve()
      await release.promise
      await route.fulfill({ response })
      finished.resolve()
    })
    await page.getByRole('button', { name: 'Save item: Projector', exact: true }).click()
    await started.promise
    await switchAccount(page, 'student-2')
    release.resolve()
    await finished.promise
    await navigate(page, '/renter-dashboard')
    await page.getByRole('heading', { name: 'No saved items yet', exact: true }).waitFor()
    assert.equal((await state(page)).id, 'student-2')
  })

  await scenario('a late saved-items load cannot replace the next account list', async (page) => {
    await page.goto(`${origin}/login`)
    const started = Promise.withResolvers()
    const release = Promise.withResolvers()
    const finished = Promise.withResolvers()
    let first = true
    await page.route('**/api/saved-items', async (route) => {
      if (!first || route.request().method() !== 'GET') return route.continue()
      first = false
      started.resolve()
      await release.promise
      await route.fulfill({ status: 200, json: [data.listings[1]] })
      finished.resolve()
    })
    await demo(page)
    await started.promise
    await switchAccount(page, 'student-2')
    release.resolve()
    await finished.promise
    await navigate(page, '/renter-dashboard')
    await page.getByRole('heading', { name: 'No saved items yet', exact: true }).waitFor()
    assert.equal((await state(page)).id, 'student-2')
  })

  assert.ok(passed > 0, 'No session scenarios selected.')
  console.log(`${passed} ${browserType} session scenarios passed.`)
} finally {
  await browser?.close()
  await vite?.close()
  await backend.close()
}
