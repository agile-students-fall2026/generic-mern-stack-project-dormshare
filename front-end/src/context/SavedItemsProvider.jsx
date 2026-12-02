import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Outlet } from 'react-router-dom'
import { getSavedListings, saveListing, unsaveListing } from '../services/savedItems.js'
import { SavedItemsContext } from './SavedItemsContext.js'
import { CURRENT_USER_ID, getMockDataRevision, subscribeMockDataIdentity } from '../services/mockDataService.js'

function SavedItemsProvider() {
  const revision = useSyncExternalStore(subscribeMockDataIdentity, getMockDataRevision)
  return <SavedItemsSession key={revision} revision={revision} userId={CURRENT_USER_ID} />
}

function SavedItemsSession({ revision, userId }) {
  const [savedListings, setSavedListings] = useState(userId ? null : [])
  const [loadError, setLoadError] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const pending = useRef(new Set())
  const mounted = useRef(false)
  const [pendingIds, setPendingIds] = useState(() => new Set())

  useEffect(() => {
    mounted.current = true
    let current = true
    if (userId) getSavedListings().then(
      (listings) => { if (current) setSavedListings(listings) },
      (error) => { if (current) setLoadError(error) },
    )
    return () => { current = false; mounted.current = false }
  }, [attempt, userId])

  function retry() {
    setLoadError(null)
    setAttempt((value) => value + 1)
  }

  async function setListingSaved(listingId, saved) {
    if (!userId) throw new Error('Please sign in to save items.')
    const current = () => mounted.current && revision === getMockDataRevision()
    if (pending.current.has(listingId)) return
    pending.current.add(listingId)
    setPendingIds(new Set(pending.current))

    try {
      if (saved) {
        const listing = await saveListing(listingId)
        if (!current()) return
        setSavedListings((current) =>
          current.some((item) => item.id === listingId) ? current : [...current, listing],
        )
      } else {
        await unsaveListing(listingId)
        if (!current()) return
        setSavedListings((current) => current.filter((listing) => listing.id !== listingId))
      }
    } finally {
      if (current()) {
        pending.current.delete(listingId)
        setPendingIds(new Set(pending.current))
      }
    }
  }

  return (
    <SavedItemsContext.Provider value={{ savedListings, loadError, retry, pendingIds, setListingSaved }}>
      <Outlet />
    </SavedItemsContext.Provider>
  )
}

export default SavedItemsProvider
