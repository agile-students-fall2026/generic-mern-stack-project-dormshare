// Timing rules for Conversation.jsx, kept separate so they can be tested without a browser.

// After a message is sent, clear the box only if it still holds what was sent, so a
// second message typed while the first was sending is kept.
export const draftAfterSend = (currentDraft, sentDraft) => (currentDraft === sentDraft ? '' : currentDraft)

// Removing/changing a reference while a send is pending must survive its result.
export const referenceAfterSend = (currentReference, sentReference) => (currentReference === sentReference ? null : currentReference)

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

// Keeps one open chat in step with the server (#176). `load` fetches the chat without
// touching the shared cache, and `apply` shows a chat and saves it to the cache.
// - save(work) runs one of the user's own changes (message, offer, accept, decline).
//   While any change is saving, refreshes are skipped. If `work` rejects, so does
//   save(), so callers like the offer form can show the error and keep their values.
// - show(chat) shows a change's result straight away.
// - refresh() loads the chat and applies it only if nothing newer was shown and no
//   change started in the meantime, so a slow refresh can never roll back the screen
//   or the cache.
// - stop() is called when the chat closes. A refresh still waiting for the server
//   then never applies, so a page you left can't overwrite newer cached messages.
//   start() turns refreshing back on (React's StrictMode mounts, cleans up and
//   mounts again in development); a refresh begun before stop() still never applies.
export function createChatSync({ load, apply }) {
  let version = 0
  let saving = 0
  let stopped = false
  return {
    get saving() { return saving > 0 },
    async save(work) {
      saving += 1
      version += 1
      try {
        return await work()
      } finally {
        saving -= 1
      }
    },
    show(chat) {
      version += 1
      apply(chat)
    },
    async refresh() {
      if (stopped || saving > 0) return false
      const check = ++version
      const fresh = await load()
      if (stopped || check !== version || saving > 0) return false
      apply(fresh)
      return true
    },
    start() {
      stopped = false
    },
    stop() {
      stopped = true
      version += 1
    },
  }
}
