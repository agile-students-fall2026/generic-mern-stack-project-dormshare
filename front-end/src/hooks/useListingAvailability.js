import { useCallback, useEffect, useState } from 'react'
import { api } from '../services/api.js'

export function useListingAvailability(listingId) {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt((value) => value + 1), [])
  useEffect(() => {
    let active = true, running = false
    const refresh = async () => {
      if (running || document.visibilityState === 'hidden') return
      running = true
      try {
        const { ranges } = await api(`/listings/${encodeURIComponent(listingId)}/availability`, { token: null })
        if (active) setResult({ listingId, ranges })
      } catch (error) {
        if (active) setResult((previous) => ({ listingId, ranges: previous?.listingId === listingId ? previous.ranges : undefined, error }))
      } finally { running = false }
    }
    void refresh()
    const timer = setInterval(refresh, 15000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [listingId, attempt])
  const current = result?.listingId === listingId ? result : null
  return { ranges: current?.ranges ?? [], ready: Boolean(current?.ranges), error: current?.error, retry }
}
