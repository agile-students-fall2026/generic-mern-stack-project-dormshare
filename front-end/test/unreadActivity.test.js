import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers'
import { createUnreadActivity, unreadCounts, badgeCount, conversationAlertId } from '../src/services/unreadActivity.js'

const message = { id: 'message-1-2', category: 'Message', isRead: false }
const rental = { id: 'rental-1-confirmed', category: 'Rental', isRead: false }
const deferred = () => {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

test('badges count unread alerts and cap only their visible text', () => {
  assert.deepEqual(unreadCounts([message, rental, { ...message, isRead: true }]), { notifications: 2, messages: 1 })
  assert.deepEqual(unreadCounts([]), { notifications: 0, messages: 0 })
  assert.equal(badgeCount(5), '5')
  assert.equal(badgeCount(100), '99+')
})

test('only the loaded latest incoming message can be acknowledged', () => {
  const chat = { id: 1, messages: [{ id: 2, senderId: 'other' }] }
  assert.equal(conversationAlertId(chat, 'me'), 'message-1-2')
  assert.equal(conversationAlertId(chat, 'other'), null)
  assert.equal(conversationAlertId({ id: 1, messages: [] }, 'me'), null)
  assert.equal(conversationAlertId(chat, null), null)
})

test('refresh failures retain counts and hidden tabs do not poll', async (t) => {
  let visible = true, fail = false, calls = 0
  const store = createUnreadActivity({ userId: 'me', isVisible: () => visible, load: async () => {
    calls += 1
    if (fail) throw new Error('Offline')
    return [message, rental]
  } })
  t.after(() => store.stop())
  store.start()
  await store.refresh()
  fail = true
  await store.refresh()
  assert.deepEqual(store.getSnapshot(), { notifications: 2, messages: 1 })
  visible = false
  await store.refresh()
  assert.equal(calls, 2)
})

test('a successful read beats an older refresh and queues fresh server state', async (t) => {
  const slow = deferred()
  const fresh = deferred()
  let changed, calls = 0
  const store = createUnreadActivity({ userId: 'me', isVisible: () => true,
    subscribeChanges: (listener) => { changed = listener; return () => {} },
    load: () => [Promise.resolve([message]), slow.promise, fresh.promise][calls++],
  })
  t.after(() => store.stop())
  store.start()
  await store.refresh()
  const request = store.refresh()
  changed({ notification: { ...message, isRead: true } })
  assert.deepEqual(store.getSnapshot(), { notifications: 0, messages: 0 })
  slow.resolve([message])
  await request
  assert.equal(calls, 3)
  assert.deepEqual(store.getSnapshot(), { notifications: 0, messages: 0 })
  fresh.resolve([{ ...message, isRead: true }])
})

test('read-all, mark-unread and newly arriving alerts update both counts', async (t) => {
  let changed, rows = [message, rental]
  const store = createUnreadActivity({ userId: 'me', isVisible: () => true,
    subscribeChanges: (listener) => { changed = listener; return () => {} }, load: async () => rows,
  })
  t.after(() => store.stop())
  store.start()
  await store.refresh()
  rows = rows.map((item) => ({ ...item, isRead: true }))
  changed({ notifications: rows })
  assert.equal(store.getSnapshot().notifications, 0)
  rows = [message, rows[1]]
  changed({ notification: message })
  assert.equal(store.getSnapshot().messages, 1)
  await store.refresh()
  rows = [...rows, { ...message, id: 'message-2-3' }]
  await store.refresh()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(store.getSnapshot().messages, 2)
})

test('stopped and signed-out stores cannot publish stale account data', async () => {
  const slow = deferred()
  const old = createUnreadActivity({ userId: 'old', isVisible: () => true, load: () => slow.promise })
  old.start()
  const pending = old.refresh()
  old.stop()
  slow.resolve([message])
  await pending
  assert.equal(old.getSnapshot().notifications, 0)
  const guest = createUnreadActivity({ userId: null, load: () => { throw new Error('Must not request as guest') } })
  guest.start()
  await guest.refresh()
  assert.equal(guest.getSnapshot().notifications, 0)
  guest.stop()
})
