import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { pageTitle } from './pageTitle.js'

export default function RouteTitle() {
  const { pathname, search } = useLocation()

  useEffect(() => {
    document.title = pageTitle({ pathname, search })
  }, [pathname, search])

  return null
}
