import { useEffect, useState, useSyncExternalStore } from 'react'
import { Outlet } from 'react-router-dom'
import { getMockDataRevision, loadMockData, subscribeMockDataIdentity } from '../services/mockDataService.js'

function MockData() {
  const revision = useSyncExternalStore(subscribeMockDataIdentity, getMockDataRevision)
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const key = `${revision}:${attempt}`
  const status = result?.key === key ? result.status : 'loading'

  useEffect(() => {
    let current = true
    loadMockData().then(
      () => { if (current) setResult({ key, status: 'ready' }) },
      (loadError) => {
        if (!current) return
        setResult({ key, status: 'error', error: loadError.message })
      },
    )
    return () => { current = false }
  }, [key])

  if (status === 'ready') return <Outlet />

  return (
    <main className="page">
      {status === 'loading' ? <p role="status">Loading data...</p> : <>
        <p role="alert">Could not load listings and rentals. {result.error}</p>
        <button type="button" className="primary-button" onClick={() => {
          setAttempt((value) => value + 1)
        }}>Try again</button>
      </>}
    </main>
  )
}

export default MockData
