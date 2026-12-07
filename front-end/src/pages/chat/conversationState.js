// Timing rules for Conversation.jsx, kept separate so they can be tested without a browser.

// After a message is sent, clear the box only if it still holds what was sent, so a
// second message typed while the first was sending is kept.
export const draftAfterSend = (currentDraft, sentDraft) => (currentDraft === sentDraft ? '' : currentDraft)

// How often open chats and the Messages list check the server for new messages and
// offer changes. 3 seconds keeps replies feeling quick while each open tab only sends
// one small request at a time, and none while the tab is hidden.
export const REFRESH_INTERVAL_MS = 3000

// Never check more often than this, even if a caller passes a smaller or invalid
// interval, so a mistake can't flood the server with requests.
export const MIN_REFRESH_INTERVAL_MS = 1000

// Calls refresh every `interval` ms while isVisible() says the page can be seen, and
// never starts a second refresh while one is still running. A failed refresh is ignored;
// the next tick tries again. tick() can also be called directly, e.g. when the tab
// becomes visible again. Call stop() to end it; nothing runs after that.
export function startAutoRefresh(refresh, { interval = REFRESH_INTERVAL_MS, isVisible = () => true } = {}) {
  const every = Number.isFinite(interval) && interval >= MIN_REFRESH_INTERVAL_MS ? interval : REFRESH_INTERVAL_MS
  let running = false
  let stopped = false
  const tick = async () => {
    if (stopped || running || !isVisible()) return
    running = true
    try {
      await refresh()
    } catch {
      // Keep what is on screen; the next tick tries again.
    } finally {
      running = false
    }
  }
  const timer = setInterval(tick, every)
  return {
    tick,
    stop: () => {
      stopped = true
      clearInterval(timer)
    },
  }
}

// Hands out increasing numbers, one per update to the conversation. A slow response
// checks isLatest() before showing itself, so it can't replace a newer update.
export function createUpdateCounter() {
  let latest = 0
  return {
    next: () => ++latest,
    isLatest: (id) => id === latest,
  }
}
