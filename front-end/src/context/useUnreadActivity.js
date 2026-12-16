import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import { createUnreadActivity } from '../services/unreadActivity.js'

export function useUnreadActivity(userId) {
  const { pathname, search } = useLocation()
  const store = useMemo(() => createUnreadActivity({ userId }), [userId])
  const counts = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)

  useEffect(() => {
    store.start()
    const refresh = () => { void store.refresh() }
    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
      store.stop()
    }
  }, [store, pathname, search])

  return counts
}
