import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createApp } from '../../../back-end/app.js'
import { atlasDatabaseName, connectDatabase } from '../../../back-end/database/connection.js'
import { userSchema } from '../../../back-end/models/user.js'
import { verificationLimitSchema } from '../../../back-end/models/verificationLimit.js'
import { createBrevoDelivery } from '../../../back-end/services/recoveryDelivery.js'
import { createTokenService } from '../../../back-end/services/tokens.js'
import { mockData } from '../../../back-end/test/fixtures.js'
import { startTestServer } from '../../../back-end/test/helpers/server.js'

// Explicit Atlas opt-in. Provider requests are captured locally and never sent.
const uri = process.env.TEST_MONGODB_URI
if (!uri || !/^dormshare_test(?:_[a-zA-Z0-9]+)?$/.test(atlasDatabaseName(uri))) {
  throw new Error('Use TEST_MONGODB_URI with a dedicated Atlas test database.')
}
const playwright = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browserType = process.env.BROWSER || 'chromium'
const prefix = `test239_browser_${randomUUID().replaceAll('-', '')}`
const created = []
const deliveries = new Map()
const password = 'Synthetic signup browser password 239'
let now = Date.now()
let failNext = false
let server
let vite
let browser
let app
let passed = 0
const connection = await connectDatabase({ uri })

try {
  for (const suffix of ['users', 'limits']) {
    const name = `${prefix}_${suffix}`
    await connection.createCollection(name)
    created.push(name)
  }
  const User = connection.model('Browser239User', userSchema, `${prefix}_users`)
  const VerificationLimit = connection.model('Browser239Limit', verificationLimitSchema, `${prefix}_limits`)
  await Promise.all([User.init(), VerificationLimit.init()])
  const deliver = createBrevoDelivery({ apiKey: 'synthetic-browser-provider-key', from: 'dormshare@example.test',
    fromName: 'DormShare', fetchImpl: async (url, options) => {
      assert.equal(url, 'https://api.brevo.com/v3/smtp/email')
      const body = JSON.parse(options.body)
      if (failNext) { failNext = false; return new Response('{}', { status: 503 }) }
      const code = body.textContent.match(/\b\d{6}\b/)?.[0]
      assert.ok(code, 'The synthetic provider must receive a signup code')
      deliveries.set(body.to[0].email, code)
      return new Response('{"messageId":"synthetic-browser-message"}', { status: 201 })
    } })
  app = createApp({ database: { connection, models: { User, VerificationLimit } },
    recovery: { secret: randomBytes(32).toString('hex'), deliver, now: () => now },
    tokens: createTokenService({ secret: randomBytes(32).toString('hex') }), store: { load: async () => mockData() } })
  server = await startTestServer(app)
  vite = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)),
    server: { host: '127.0.0.1', port: 0, proxy: { '/api': server.baseUrl } } })
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await playwright[browserType].launch({ headless: true })

  async function api(path, body) {
    const response = await fetch(`${server.baseUrl}/api/auth/${path}`, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: response.status, body: await response.json() }
  }
  async function scenario(name, run) {
    if (process.env.VERIFICATION_SCENARIO && !name.includes(process.env.VERIFICATION_SCENARIO)) return
    now += 16 * 60000
    const context = await browser.newContext()
    const page = await context.newPage()
    await page.clock.install({ time: now })
    const errors = []
    const requests = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('response', response => {
      if (response.url().includes('/api/auth/')) requests.push({ path: new URL(response.url()).pathname, status: response.status() })
    })
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    try {
      await run(page)
      assert.deepEqual(errors, [])
      passed += 1
      console.log(`PASS ${browserType}: ${name}`)
    } catch (error) {
      await page.screenshot({ path: `/tmp/dormshare-signup-${browserType}-failure.png`, fullPage: true })
      console.error(JSON.stringify({ requests, page: await page.locator('main').innerText() }))
      throw error
    } finally { await context.close() }
  }
  async function signup(page, email) {
    await page.goto(`${origin}/signup`)
    await page.getByLabel('Full name', { exact: true }).fill('Synthetic browser student')
    await page.getByLabel('NYU email', { exact: true }).fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    const response = page.waitForResponse(response => response.url().endsWith('/api/auth/signup'))
    await page.getByRole('button', { name: 'Create account', exact: true }).click()
    const result = await response
    assert.equal(result.status(), 201)
    const body = await result.json()
    assert.equal(Object.hasOwn(body, 'demoCode'), false)
    assert.equal(Object.hasOwn(body, 'token'), false)
    await page.waitForURL('**/verify-email')
    await page.getByRole('heading', { name: 'Verify your email', exact: true }).waitFor()
    return body
  }
  async function advanceCooldown(page) {
    now += 61000
    await page.clock.fastForward(61000)
    await page.getByRole('button', { name: 'Resend code', exact: true }).waitFor()
  }
  async function confirm(page, code) {
    await page.getByLabel('Verification code', { exact: true }).fill(code)
    await page.getByRole('button', { name: 'Verify email', exact: true }).click()
  }

  await scenario('signup, reload, resend, verify and sign in use real Atlas state', async page => {
    const email = 'signup-browser239@nyu.edu'
    await signup(page, email)
    const first = deliveries.get(email)
    assert.ok(first)
    assert.equal((await page.locator('main').innerText()).includes(first), false)
    const stored = await page.evaluate(() => JSON.parse(sessionStorage.getItem('dormshare-pending-verification')))
    assert.equal(stored.email, email)
    assert.equal(Object.hasOwn(stored, 'demoCode'), false)
    assert.equal(Object.hasOwn(stored, 'code'), false)
    await page.reload()
    await page.getByText(email, { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: /Resend in/ }).isDisabled(), true)
    await advanceCooldown(page)
    await page.getByRole('button', { name: 'Resend code', exact: true }).click()
    await page.getByRole('status').filter({ hasText: 'If this email needs verification' }).waitFor()
    await app.locals.verification.idle()
    const latest = deliveries.get(email)
    assert.notEqual(latest, first)
    await confirm(page, first)
    await page.getByRole('alert').filter({ hasText: 'invalid or has expired' }).waitFor()
    await confirm(page, latest)
    await page.waitForURL('**/login')
    assert.equal(await page.evaluate(() => sessionStorage.getItem('dormshare-pending-verification')), null)
    await page.getByLabel('NYU email', { exact: true }).fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL('**/setup-profile')
    assert.ok(await page.evaluate(() => sessionStorage.getItem('dormshare-session-token')))
    assert.equal((await User.findOne({ email }).lean()).emailVerified, true)
  })

  await scenario('returning unverified student can reopen verification from login', async page => {
    const email = 'returning-browser239@nyu.edu'
    assert.equal((await api('signup', { fullName: 'Returning student', email, password })).status, 201)
    now += 61000
    await page.goto(`${origin}/login`)
    await page.getByRole('link', { name: 'Verify your email', exact: true }).click()
    await page.getByRole('heading', { name: 'Verify your email', exact: true }).waitFor()
    await page.getByLabel('NYU email', { exact: true }).fill(email)
    await page.getByRole('button', { name: 'Send verification code', exact: true }).click()
    await page.getByLabel('Verification code', { exact: true }).waitFor()
    await app.locals.verification.idle()
    await confirm(page, deliveries.get(email))
    await page.waitForURL('**/login')
    assert.equal(await User.countDocuments({ email }), 1)
  })

  await scenario('failed signup email preserves the account and permits resend', async page => {
    const email = 'retry-browser239@nyu.edu'
    failNext = true
    const body = await signup(page, email)
    assert.equal(body.verification.delivery, 'failed')
    await page.getByRole('alert').filter({ hasText: 'account was created' }).waitFor()
    assert.equal(await User.countDocuments({ email }), 1)
    await advanceCooldown(page)
    await page.getByRole('button', { name: 'Resend code', exact: true }).click()
    await page.getByRole('status').filter({ hasText: 'If this email needs verification' }).waitFor()
    await app.locals.verification.idle()
    await confirm(page, deliveries.get(email))
    await page.waitForURL('**/login')
    assert.equal((await User.findOne({ email }).lean()).emailVerified, true)
  })

  await scenario('changing email preserves access to the current code during cooldown', async page => {
    const email = 'change-browser239@nyu.edu'
    await signup(page, email)
    const code = deliveries.get(email)
    await page.getByRole('button', { name: 'Use a different email', exact: true }).click()
    await page.getByLabel('NYU email', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Back to code entry', exact: true }).count(), 1)
    assert.equal(await page.getByRole('button', { name: /Send verification code|Resend in/ }).isDisabled(), true)
    await page.getByRole('button', { name: 'Back to code entry', exact: true }).click()
    await confirm(page, code)
    await page.waitForURL('**/login')
  })
  console.log(`${passed} ${browserType} signup verification browser cases passed.`)
} finally {
  await browser?.close()
  await vite?.close()
  await app?.locals.verification.idle()
  await server?.close()
  try {
    for (const name of created) await connection.collection(name).drop()
  } finally { await connection.close() }
}
