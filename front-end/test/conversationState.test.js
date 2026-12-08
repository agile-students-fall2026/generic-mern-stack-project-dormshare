import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers'
import { createChatSync, createUpdateCounter, draftAfterSend, referenceAfterSend, startAutoRefresh } from '../src/pages/chat/conversationState.js'

// Lets pending promise callbacks run, like a refresh finishing.
const settle = () => new Promise((resolve) => setImmediate(resolve))

test('auto-refresh runs every interval until stopped', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  let calls = 0
  const autoRefresh = startAutoRefresh(async () => { calls += 1 }, { interval: 5000 })

  t.mock.timers.tick(4999)
  assert.equal(calls, 0)
  t.mock.timers.tick(1)
  assert.equal(calls, 1)
  await settle()
  t.mock.timers.tick(5000)
  assert.equal(calls, 2)

  autoRefresh.stop()
  await settle()
  t.mock.timers.tick(20000)
  assert.equal(calls, 2)
})

test('auto-refresh never runs two refreshes at once', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  let calls = 0
  let finish
  const autoRefresh = startAutoRefresh(() => {
    calls += 1
    return new Promise((resolve) => { finish = resolve })
  }, { interval: 5000 })

  t.mock.timers.tick(5000)
  t.mock.timers.tick(5000)
  await autoRefresh.tick()
  assert.equal(calls, 1, 'still waiting on the first refresh')

  finish()
  await settle()
  t.mock.timers.tick(5000)
  assert.equal(calls, 2)
  autoRefresh.stop()
})

test('auto-refresh pauses while the page is hidden and resumes after', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  let visible = false
  let calls = 0
  const autoRefresh = startAutoRefresh(async () => { calls += 1 }, { interval: 5000, isVisible: () => visible })

  t.mock.timers.tick(15000)
  assert.equal(calls, 0)

  visible = true
  await autoRefresh.tick()
  assert.equal(calls, 1, 'refreshes right away when the tab is visible again')
  autoRefresh.stop()
})

test('a failed auto-refresh is ignored and the next tick tries again', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  let calls = 0
  const autoRefresh = startAutoRefresh(async () => {
    calls += 1
    if (calls === 1) throw new Error('offline')
  }, { interval: 5000 })

  await autoRefresh.tick()
  await autoRefresh.tick()
  assert.equal(calls, 2)
  autoRefresh.stop()
})

test('clears the message box when it still holds the sent message', () => {
  assert.equal(draftAfterSend('On my way.', 'On my way.'), '')
})

test('keeps a second message typed while the first was sending', () => {
  assert.equal(draftAfterSend('Running late', 'On my way.'), 'Running late')
})

test('only the latest update counts as current', () => {
  const updates = createUpdateCounter()
  const first = updates.next()
  assert.equal(updates.isLatest(first), true)
  const second = updates.next()
  assert.equal(updates.isLatest(first), false)
  assert.equal(updates.isLatest(second), true)
})

// Replays the race from review: an action fails and starts a refresh, a retry succeeds,
// and then the slow refresh returns with the older conversation.
test('a slow refresh after an error cannot replace a successful retry', async () => {
  const updates = createUpdateCounter()
  let shown = ['Hello']
  const show = (messages) => {
    updates.next()
    shown = messages
  }

  let finishRefresh
  const refresh = updates.next()
  const slowRefresh = new Promise((resolve) => { finishRefresh = resolve })
    .then((messages) => { if (updates.isLatest(refresh)) shown = messages })

  show(['Hello', 'Retry worked'])
  finishRefresh(['Hello'])
  await slowRefresh

  assert.deepEqual(shown, ['Hello', 'Retry worked'])
})

test('a refresh with nothing newer is still shown', async () => {
  const updates = createUpdateCounter()
  let shown = ['Old offer pending']
  const refresh = updates.next()
  await Promise.resolve(['Offer countered']).then((messages) => {
    if (updates.isLatest(refresh)) shown = messages
  })
  assert.deepEqual(shown, ['Offer countered'])
})


test('send completion clears only the submitted reference and preserves removal or replacement', () => {
  const sent = { type: 'quick', id: 1 }
  const replacement = { type: 'quick', id: 2 }
  assert.equal(referenceAfterSend(sent, sent), null)
  assert.equal(referenceAfterSend(null, sent), null)
  assert.equal(referenceAfterSend(replacement, sent), replacement)
})
test('auto-refresh checks every 3 seconds by default', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  let calls = 0
  const autoRefresh = startAutoRefresh(async () => { calls += 1 })
  t.mock.timers.tick(2999)
  await Promise.resolve()
  assert.equal(calls, 0)
  t.mock.timers.tick(1)
  await Promise.resolve()
  assert.equal(calls, 1)
  autoRefresh.stop()
})

test('auto-refresh ignores intervals that would flood the server', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  for (const interval of [0, -5, 10, Number.NaN, Infinity]) {
    let calls = 0
    const autoRefresh = startAutoRefresh(async () => { calls += 1 }, { interval })
    t.mock.timers.tick(2999)
    await Promise.resolve()
    assert.equal(calls, 0, `interval ${interval} falls back to 3 seconds`)
    t.mock.timers.tick(1)
    await Promise.resolve()
    assert.equal(calls, 1)
    autoRefresh.stop()
  }
})

test('auto-refresh does nothing once stopped, even when ticked directly', async () => {
  let calls = 0
  const autoRefresh = startAutoRefresh(async () => { calls += 1 })
  autoRefresh.stop()
  await autoRefresh.tick()
  assert.equal(calls, 0)
})

// A promise the test resolves or rejects by hand, like a slow request.
function deferred() {
  let resolve
  let reject
  const promise = new Promise((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

// A chat view in miniature: `screen` is what the page shows and `cache` is the shared
// cache. apply() updates both, like Conversation.jsx does.
function chatHarness(load) {
  const state = { screen: { messages: [1] }, cache: { messages: [1] }, loads: 0 }
  const sync = createChatSync({
    load: () => { state.loads += 1; return load() },
    apply: (chat) => { state.cache = chat; state.screen = chat },
  })
  return { state, sync }
}

test('a slow refresh that finishes after a successful send changes neither the screen nor the cache', async () => {
  const slow = deferred()
  const { state, sync } = chatHarness(() => slow.promise)

  const refreshing = sync.refresh()
  await sync.save(async () => sync.show({ messages: [1, 2] }))
  slow.resolve({ messages: [1] })

  assert.equal(await refreshing, false, 'the older refresh is dropped')
  assert.deepEqual(state.screen, { messages: [1, 2] })
  assert.deepEqual(state.cache, { messages: [1, 2] }, 'the cache keeps the sent message')
})

test('a refresh that finishes while a change is still saving is dropped', async () => {
  const slow = deferred()
  const offer = deferred()
  const { state, sync } = chatHarness(() => slow.promise)

  const refreshing = sync.refresh()
  const saving = sync.save(() => offer.promise)
  slow.resolve({ messages: [1] })
  assert.equal(await refreshing, false)
  offer.resolve()
  await saving
  assert.deepEqual(state.cache, { messages: [1] }, 'nothing was applied')
})

test('no refresh runs while an offer is saving, across several intervals, and refreshing resumes after', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { state, sync } = chatHarness(async () => ({ messages: [1, 2, 3] }))
  const autoRefresh = startAutoRefresh(() => sync.refresh(), { interval: 3000 })

  const offer = deferred()
  const saving = sync.save(async () => { await offer.promise; sync.show({ messages: [1, 2] }) })
  for (let i = 0; i < 3; i += 1) {
    t.mock.timers.tick(3000)
    await settle()
  }
  assert.equal(state.loads, 0, 'paused while the offer is saving')
  assert.equal(sync.saving, true)

  offer.resolve()
  await saving
  assert.equal(sync.saving, false)
  assert.deepEqual(state.screen, { messages: [1, 2] })

  t.mock.timers.tick(3000)
  await settle()
  assert.equal(state.loads, 1, 'refreshing resumes after the offer is saved')
  assert.deepEqual(state.screen, { messages: [1, 2, 3] })
  autoRefresh.stop()
})

test('a failed offer still reaches the form, and refreshing resumes afterwards', async () => {
  const { state, sync } = chatHarness(async () => ({ messages: [1, 9] }))
  await assert.rejects(sync.save(async () => { throw new Error('Offer total is too large.') }), /too large/)
  assert.equal(sync.saving, false)
  assert.equal(await sync.refresh(), true)
  assert.deepEqual(state.cache, { messages: [1, 9] })
})

test('a refresh still in flight when the chat closes never changes the cache', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const slow = deferred()
  const { state, sync } = chatHarness(() => slow.promise)
  const autoRefresh = startAutoRefresh(() => sync.refresh(), { interval: 3000 })

  t.mock.timers.tick(3000)
  await settle()
  assert.equal(state.loads, 1, 'a refresh is waiting for the server')

  // The chat closes (cleanup), then another page caches newer messages.
  autoRefresh.stop()
  sync.stop()
  state.cache = { messages: [1, 2] }

  slow.resolve({ messages: [1] })
  await settle()
  assert.deepEqual(state.cache, { messages: [1, 2] }, 'the closed chat did not roll the cache back')
  assert.equal(await sync.refresh(), false, 'and it never refreshes again')
  assert.equal(state.loads, 1)
})

test('restarting after a stop (React StrictMode) refreshes again, but never applies the old refresh', async () => {
  const slow = deferred()
  let next = () => slow.promise
  const { state, sync } = chatHarness(() => next())

  const old = sync.refresh()
  sync.stop()
  sync.start()
  slow.resolve({ messages: [1] })
  assert.equal(await old, false, 'the refresh from before the stop is dropped')

  next = async () => ({ messages: [1, 2, 3] })
  assert.equal(await sync.refresh(), true, 'a new refresh works after start()')
  assert.deepEqual(state.cache, { messages: [1, 2, 3] })
})
