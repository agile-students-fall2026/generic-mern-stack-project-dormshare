import { getNotifications, subscribeNotificationChanges } from './notifications.js'

const emptyCounts = Object.freeze({ notifications: 0, messages: 0 })
export const badgeCount = (count) => count > 99 ? '99+' : String(count)

export function unreadCounts(items) {
  const unread = items.filter((item) => !item.isRead)
  return { notifications: unread.length, messages: unread.filter((item) => item.category === 'Message').length }
}

// The server's message alert identifies exactly the latest incoming message.
// Never acknowledge a newer reply than the conversation actually displayed.
export function conversationAlertId(conversation, userId) {
  const last = conversation?.messages?.at(-1)
  return userId && last && String(last.senderId) !== String(userId)
    ? `message-${conversation.id}-${last.id}` : null
}

// One store per signed-in account. No token, alert content or count is persisted
// in the browser. Successful mutations invalidate older in-flight refreshes.
export function createUnreadActivity({ userId, load = getNotifications,
  subscribeChanges = subscribeNotificationChanges,
  isVisible = () => document.visibilityState !== 'hidden', interval = 15000 } = {}) {
  let snapshot = emptyCounts
  let items = []
  let active = false, running = false, queued = false, version = 0
  let timer, unsubscribe
  const listeners = new Set()
  const publish = () => {
    const next = unreadCounts(items)
    if (next.notifications === snapshot.notifications && next.messages === snapshot.messages) return
    snapshot = next
    for (const listener of listeners) listener()
  }
  const refresh = async () => {
    if (!active || !isVisible()) return
    if (running) { queued = true; return }
    running = true
    const requestVersion = version
    try {
      const fresh = await load()
      if (active && requestVersion === version) { items = fresh; publish() }
    } catch {
      // Navigation stays usable offline; the next foreground refresh retries.
    } finally {
      running = false
      if (active && queued) { queued = false; void refresh() }
    }
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    refresh,
    start() {
      if (active || !userId) return
      active = true
      unsubscribe = subscribeChanges((change) => {
        version += 1
        if (change.notifications) items = change.notifications
        else items = items.map((item) => item.id === change.notification.id ? change.notification : item)
        publish()
        void refresh()
      })
      timer = setInterval(refresh, interval)
    },
    stop() {
      active = false
      version += 1
      queued = false
      clearInterval(timer)
      unsubscribe?.()
    },
  }
}
