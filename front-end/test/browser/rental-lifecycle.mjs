// Synthetic local journeys only. No provider accounts or messages are used.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { createTestApp } from '../../../back-end/test/helpers/app.js'
import { mockResponse } from '../fixtures.js'
const playwright = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browserName = process.env.DESKTOP_BROWSER || 'chromium'
assert(['chromium', 'firefox', 'webkit'].includes(browserName), 'Unknown DESKTOP_BROWSER')
async function fixture(t) {
  const data = mockResponse()
  data.rentals = []; data.conversations = []; data.reviews = []
  for (const user of data.users) Object.assign(user, { kind: 'demo', authVersion: 0 })
  const app = createTestApp({ store: { load: async () => data }, demoLogin: true })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  const browser = await playwright[browserName].launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) })
  const errors = [], escapedRequests = []
  t.after(async () => {
    await browser.close(); await new Promise(resolve => server.close(resolve))
    assert.deepEqual(errors, []); assert.deepEqual(escapedRequests, [])
  })
  async function signIn(user, { timezoneId } = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', ...(timezoneId ? { timezoneId } : {}) })
    const page = await context.newPage()
    page.setDefaultTimeout(7000)
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => {
      const url = route.request().url()
      if (url.startsWith(origin)) return route.continue()
      escapedRequests.push(url); return route.abort()
    })
    await page.goto(`${origin}/login`)
    await page.getByLabel('Sample user', { exact: true }).selectOption(user)
    await page.getByRole('button', { name: 'Sign in to demo', exact: true }).click()
    await page.waitForURL('**/browse')
    return page
  }
  return { data, origin, signIn }
}
const rental = (id, changes = {}) => ({
  id, listingId: 1, ownerId: 'owner-1', borrowerId: 'student-2',
  startDate: '2099-06-01', endDate: '2099-06-03', status: 'active', totalPrice: 10,
  terms: { pricePerDay: 5, rentalTerms: 'Return clean.' }, createdAt: '2099-05-01', extensionRequest: null, ...changes,
})
test('date request to chat counter keeps one booking and clears incoming requests', async t => {
  const { data, origin, signIn } = await fixture(t)
  const borrower = await signIn('student-2')
  await borrower.goto(`${origin}/listings/1/request?start=2099-06-01&end=2099-06-03`)
  await borrower.getByRole('button', { name: 'Send request', exact: true }).click()
  await borrower.getByRole('heading', { name: 'Booking summary', exact: true }).waitFor()
  const id = data.rentals[0].id
  const owner = await signIn('owner-1')
  await owner.goto(`${origin}/booking-requests`)
  await owner.getByRole('button', { name: 'Message / counter offer', exact: true }).click()
  await owner.waitForURL(url => url.searchParams.get('request') === String(id))
  await owner.getByRole('button', { name: 'Make an offer', exact: true }).click()
  assert.equal(await owner.getByLabel('Start date', { exact: true }).inputValue(), '2099-06-01')
  assert.equal(await owner.getByLabel('Return date', { exact: true }).inputValue(), '2099-06-03')
  assert.equal(await owner.getByLabel('Total amount ($)', { exact: true }).inputValue(), '10')
  await owner.getByLabel('Total amount ($)', { exact: true }).fill('8')
  await owner.getByLabel('Return date', { exact: true }).fill('2099-06-04')
  await owner.getByRole('button', { name: 'Send offer', exact: true }).click()
  await owner.getByRole('dialog').waitFor({ state: 'detached' })
  await borrower.goto(`${origin}/inbox?conversation=${data.conversations[0].id}`)
  await borrower.getByRole('button', { name: 'Accept and view booking', exact: true }).click()
  await borrower.waitForURL(`**/bookings/${id}`)
  await borrower.getByText('$8.00', { exact: true }).waitFor()
  assert.equal(data.rentals.length, 1); assert.equal(data.rentals[0].status, 'confirmed')
  assert.equal(data.rentals[0].endDate, '2099-06-04')
  await owner.goto(`${origin}/booking-requests`)
  await owner.getByRole('heading', { name: 'No pending requests', exact: true }).waitFor()
  await borrower.goto(`${origin}/renter-dashboard`)
  await borrower.getByText('1 rental found', { exact: true }).waitFor()
})
test('declining then countering preserves the request after reopening chat', async t => {
  const { data, origin, signIn } = await fixture(t)
  data.rentals.push(rental(10, { status: 'requested' }))
  data.conversations.push({ id: 1, listingId: 1, participantIds: ['owner-1', 'student-2'], messages: [{
    id: 1, senderId: 'owner-1', type: 'offer', status: 'pending', totalPrice: 8,
    startDate: '2099-06-01', endDate: '2099-06-03', sourceRequestId: 10, sentAt: '2099-05-01T10:00:00Z',
  }] })
  const borrower = await signIn('student-2')
  await borrower.goto(`${origin}/inbox?conversation=1`)
  await borrower.getByRole('button', { name: 'Decline offer', exact: true }).click()
  await borrower.getByText('Declined', { exact: true }).waitFor()
  await borrower.reload()
  await borrower.getByRole('button', { name: 'Make / counter offer', exact: true }).click()
  assert.equal(await borrower.getByLabel('Total amount ($)', { exact: true }).inputValue(), '8')
  await borrower.getByLabel('Total amount ($)', { exact: true }).fill('9')
  await borrower.getByRole('button', { name: 'Send offer', exact: true }).click()
  await borrower.getByRole('dialog').waitFor({ state: 'detached' })
  assert.equal(data.conversations[0].messages.at(-1).sourceRequestId, 10)
  const owner = await signIn('owner-1')
  await owner.goto(`${origin}/inbox?conversation=1`)
  await owner.getByRole('button', { name: 'Accept and view booking', exact: true }).click()
  await owner.waitForURL('**/bookings/10')
  assert.equal(data.rentals.length, 1); assert.equal(data.rentals[0].totalPrice, 9)
  assert.equal(data.rentals[0].status, 'confirmed')
  await owner.goto(`${origin}/booking-requests`)
  await owner.getByRole('heading', { name: 'No pending requests', exact: true }).waitFor()
  // A finished agreement does not bind the next independent rental to request 10.
  await owner.goto(`${origin}/inbox?conversation=1`)
  await owner.getByRole('button', { name: 'Make / counter offer', exact: true }).click()
  await owner.getByLabel('Start date', { exact: true }).fill('2099-07-01')
  await owner.getByLabel('Return date', { exact: true }).fill('2099-07-03')
  await owner.getByRole('button', { name: 'Send offer', exact: true }).click()
  await owner.getByRole('dialog').waitFor({ state: 'detached' })
  assert.equal(data.conversations[0].messages.at(-1).sourceRequestId, undefined)
})
for (const status of ['confirmed', 'completed']) {
  test(`a declined source offer can start a new rental once its request is ${status}`, async t => {
    const { data, origin, signIn } = await fixture(t)
    data.rentals.push(rental(10, { status }))
    data.conversations.push({ id: 1, listingId: 1, participantIds: ['owner-1', 'student-2'], messages: [{
      id: 1, senderId: 'owner-1', type: 'offer', status: 'declined', totalPrice: 8,
      startDate: '2099-06-01', endDate: '2099-06-03', sourceRequestId: 10, sentAt: '2099-05-01T10:00:00Z',
    }] })
    const borrower = await signIn('student-2')
    await borrower.goto(`${origin}/inbox?conversation=1`)
    await borrower.getByRole('button', { name: 'Make / counter offer', exact: true }).click()
    await borrower.getByLabel('Start date', { exact: true }).fill('2099-07-01')
    await borrower.getByLabel('Return date', { exact: true }).fill('2099-07-03')
    await borrower.getByRole('button', { name: 'Send offer', exact: true }).click()
    await borrower.getByRole('dialog').waitFor({ state: 'detached' })
    assert.equal(data.conversations[0].messages.at(-1).sourceRequestId, undefined)
  })
}
test('an owner can finish a return while an extension is pending', async t => {
  const { data, origin, signIn } = await fixture(t)
  const pickupCheck = { condition: 'Minor wear', accessoriesComplete: true, notes: 'Small scratch.', confirmedBy: 'student-2', confirmedAt: '2099-06-01T10:00:00.000Z' }
  data.rentals.push(rental(10, { status: 'extension_requested', pickupCheck, extensionSequence: 1, extensionRequest: { newEndDate: '2099-06-05', status: 'pending' } }))
  const owner = await signIn('owner-1')
  await owner.goto(`${origin}/bookings/10`)
  await owner.getByRole('link', { name: 'Confirm return', exact: true }).click()
  await owner.getByText('Confirming return will close the pending extension request. The agreed price stays the same.', { exact: true }).waitFor()
  await owner.getByLabel('Condition of the item returned', { exact: true }).selectOption('As described')
  await owner.getByLabel('All accessories were returned', { exact: true }).check()
  await owner.getByRole('button', { name: 'Confirm return', exact: true }).click()
  await owner.getByRole('heading', { name: 'Rental complete', exact: true }).waitFor()
  assert.equal(data.rentals[0].extensionRequest.status, 'cancelled')
  assert.equal(data.rentals[0].totalPrice, 10); assert.equal(data.rentals[0].endDate, '2099-06-03')
  assert.deepEqual(data.rentals[0].pickupCheck, pickupCheck)
  await owner.getByRole('link', { name: 'Back to booking summary', exact: true }).click()
  await owner.getByRole('link', { name: 'Write review', exact: true }).waitFor()
})
test('Lending shows and filters overdue rentals while keeping future rentals available', async t => {
  const { data, origin, signIn } = await fixture(t)
  data.rentals.push(
    rental(10, { startDate: '2020-01-01', endDate: '2020-01-03' }),
    rental(11, { startDate: '2020-01-01', endDate: '2020-01-03', status: 'extension_requested' }),
    rental(12), rental(13, { status: 'completed', startDate: '2020-01-01', endDate: '2020-01-03' }),
  )
  const owner = await signIn('owner-1')
  await owner.goto(`${origin}/owner-dashboard`)
  await owner.getByText('4 rentals found', { exact: true }).waitFor()
  assert.equal(await owner.locator('main').locator('.status-badge--overdue').count(), 2)
  await owner.getByRole('combobox', { name: /Rental status/ }).selectOption('overdue')
  await owner.getByText('2 rentals found', { exact: true }).waitFor()
  assert.equal(await owner.getByRole('link', { name: 'View booking', exact: true }).count(), 2)
  await owner.getByRole('button', { name: 'Clear filters', exact: true }).click()
  await owner.getByText('4 rentals found', { exact: true }).waitFor()
  assert.equal(data.rentals.some(row => row.status === 'overdue'), false)
})

for (const [timezoneId, time, expected] of [
  ['America/Vancouver', '01:00:00Z', 'overdue'],
  ['Asia/Tokyo', '23:00:00Z', 'active'],
]) {
  test(`Lending, booking and borrowing agree across midnight in ${timezoneId}`, async t => {
    const { data, origin, signIn } = await fixture(t)
    const today = new Date().toISOString().slice(0, 10)
    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10)
    const startDate = new Date(Date.parse(`${yesterday}T00:00:00Z`) - 86400000).toISOString().slice(0, 10)
    data.rentals.push(rental(10, { startDate, endDate: expected === 'overdue' ? yesterday : today }))
    const owner = await signIn('owner-1', { timezoneId })
    await owner.clock.install({ time: new Date(`${today}T${time}`) })
    await owner.goto(`${origin}/owner-dashboard`)
    await owner.getByText('1 rental found', { exact: true }).waitFor()
    assert.equal(await owner.locator(`.status-badge--${expected}`).count(), 1)
    await owner.getByRole('combobox', { name: /Rental status/ }).selectOption('overdue')
    await owner.getByText(`${expected === 'overdue' ? '1 rental' : '0 rentals'} found`, { exact: true }).waitFor()
    assert.equal(await owner.locator('.status-badge--overdue').count(), expected === 'overdue' ? 1 : 0)
    await owner.goto(`${origin}/bookings/10`)
    await owner.getByRole('heading', { name: 'Booking summary', exact: true }).waitFor()
    assert.equal(await owner.locator(`.status-badge--${expected}`).count(), 1, 'booking summary agrees with Lending')
    const borrower = await signIn('student-2', { timezoneId })
    await borrower.clock.install({ time: new Date(`${today}T${time}`) })
    await borrower.goto(`${origin}/renter-dashboard`)
    await borrower.getByText('1 rental found', { exact: true }).waitFor()
    assert.equal(await borrower.locator(`.status-badge--${expected}`).count(), 1, 'Borrowing agrees with Lending')
  })
}
