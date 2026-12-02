import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Outlet } from 'react-router-dom'
import { getSavedListings, saveListing, unsaveListing } from '../services/savedItems.js'
import { SavedItemsContext } from './SavedItemsContext.js'
import { CURRENT_USER_ID, getMockDataRevision, subscribeMockDataIdentity } from '../services/mockDataService.js'

function SavedItemsProvider() {
  const revision = useSyncExternalStore(subscribeMockDataIdentity, getMockDataRevision)
  const userId = CURRENT_USER_ID
  const [state, setState] = useState(() => initialState(revision, userId))
  // Reset account data before rendering children, without remounting auth pages.
  if (state.revision !== revision) setState(initialState(revision, userId))
  const { savedListings, loadError, pendingIds } = state
  const [attempt, setAttempt] = useState(0)
  const pending = useRef({ revision, ids: new Set() })
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    pending.current = { revision, ids: new Set() }
    let current = true
    if (userId) getSavedListings().then(
      (listings) => { if (current) setState((state) => ({ ...state, savedListings: listings })) },
      (error) => { if (current) setState((state) => ({ ...state, loadError: error })) },
    )
    return () => { current = false; mounted.current = false }
  }, [attempt, userId, revision])

  function retry() {
    setState((state) => ({ ...state, loadError: null }))
    setAttempt((value) => value + 1)
  }

  async function setListingSaved(listingId, saved) {
    if (!userId) throw new Error('Please sign in to save items.')
    const requests = pending.current
    const current = () => mounted.current && revision === getMockDataRevision() && requests === pending.current
    if (requests.revision !== revision || requests.ids.has(listingId)) return
    requests.ids.add(listingId)
    setState((state) => ({ ...state, pendingIds: new Set(requests.ids) }))

    try {
      if (saved) {
        const listing = await saveListing(listingId)
        if (!current()) return
        setState((state) => ({
          ...state,
          savedListings: state.savedListings.some((item) => item.id === listingId)
            ? state.savedListings : [...state.savedListings, listing],
        }))
      } else {
        await unsaveListing(listingId)
        if (!current()) return
        setState((state) => ({ ...state, savedListings: state.savedListings.filter((listing) => listing.id !== listingId) }))
      }
    } finally {
      if (current()) {
        requests.ids.delete(listingId)
        setState((state) => ({ ...state, pendingIds: new Set(requests.ids) }))
      }
    }
  }

  return (
    <SavedItemsContext.Provider value={{ savedListings, loadError, retry, pendingIds, setListingSaved }}>
      <Outlet />
    </SavedItemsContext.Provider>
  )
}

function initialState(revision, userId) {
  return { revision, savedListings: userId ? null : [], loadError: null, pendingIds: new Set() }
}

export default SavedItemsProvider
