
import { useEffect, useRef } from 'react'
import { BrowserRouter, Routes, Route, Link, useLocation } from 'react-router-dom'

import Navbar from './components/Navbar'
import RouteTitle from './components/RouteTitle.jsx'
import MockData from './components/MockData'
import SessionBoundary, { GuestOnly } from './components/SessionBoundary.jsx'
import SavedItemsProvider from './context/SavedItemsProvider.jsx'

import Welcome from './pages/auth/Welcome'
import Login from './pages/auth/Login'
import ForgotPassword from './pages/auth/ForgotPassword'
import ResetPassword from './pages/auth/ResetPassword'
import Signup from './pages/auth/Signup'
import VerifyEmail from './pages/auth/VerifyEmail'
import SetupProfile from './pages/auth/SetupProfile'
import Profile from './pages/auth/Profile'

import CreateListing from './pages/listings/CreateListing'
import MyListings from './pages/listings/MyListings'
import OwnerDashboard from './pages/ownerDashboard/OwnerDashboard'

import Browse from './pages/browse/Browse'
import ItemDetails from './pages/browse/ItemDetails'
import RenterDashboard from './pages/renterDashboard/RenterDashboard'

import Booking from './pages/booking/Booking'
import BookingDetails from './pages/booking/BookingDetails'
import BookingRequests from './pages/booking/BookingRequests'
import Extensions from './pages/booking/Extensions'
import Cancellation from './pages/booking/Cancellation'

import Inbox from './pages/chat/Inbox'
import ItemRequests from './pages/requests/ItemRequests'
import RequestsBoard from './pages/requestsBoard/RequestsBoard'

import PickupReturn from './pages/handoff/PickupReturn'
import QuickBorrow from './pages/quickBorrow/QuickBorrow'
import Report from './pages/reporting/Report'
import ReportSubmitted from './pages/reporting/ReportSubmitted'
import CommunityRules from './pages/reporting/CommunityRules'

import Reputation from './pages/reviews/Reputation'
import ReviewParticipant from './pages/reviews/ReviewParticipant'
import Notifications from './pages/notifications/Notifications'

function PageContent({ children }) {
  const { pathname, search, hash } = useLocation()
  const content = useRef(null)
  const previousPage = useRef(null)
  const requestParams = pathname === '/requests' ? new URLSearchParams(search) : null
  const pageKey = requestParams
    ? `${pathname}:${requestParams.has('new') ? 'new' : requestParams.get('request') ?? ''}`
    : pathname

  useEffect(() => {
    const pageChanged = previousPage.current !== pageKey
    previousPage.current = pageKey
    if (!hash) {
      // Changing a filter should keep keyboard focus and scroll position.
      if (pageChanged) {
        // A child may already have focused its new form. Keep that useful focus.
        const active = document.activeElement
        if (active !== content.current && content.current?.contains(active)) return
        content.current?.focus({ preventScroll: true })
        window.scrollTo(0, 0)
      }
      return
    }

    let id
    try { id = decodeURIComponent(hash.slice(1)) } catch { return }
    // Referenced request cards can arrive after the route's loading screen.
    let observer
    const revealTarget = () => {
      const target = document.getElementById(id)
      if (!target) return false
      if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'start' })
      observer?.disconnect()
      return true
    }
    if (revealTarget()) return
    observer = new MutationObserver(revealTarget)
    observer.observe(content.current, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [pageKey, hash])

  return <div id="main-content" ref={content} tabIndex={-1}>{children}</div>
}

function App() {
  return (
    <BrowserRouter>
      <RouteTitle />
      <a href="#main-content" className="ds-skip-link">Skip to content</a>
      <Navbar />

      <PageContent>
      <Routes>
        <Route element={<SavedItemsProvider />}>
          {/* Authentication */}
          <Route element={<SessionBoundary />}>
            <Route path="/" element={<GuestOnly><Welcome /></GuestOnly>} />
            <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
            <Route path="/signup" element={<GuestOnly><Signup /></GuestOnly>} />
          </Route>
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route element={<SessionBoundary requireUser />}>
            <Route path="/setup-profile" element={<SetupProfile />} />
            <Route path="/quick-borrow" element={<QuickBorrow />} />

            <Route element={<MockData />}>
              {/* Listings and owner dashboard */}
              <Route path="/listings" element={<MyListings />} />
              <Route path="/listings/new" element={<CreateListing />} />
              <Route path="/owner-dashboard" element={<OwnerDashboard />} />

              {/* Chat */}
              <Route path="/inbox" element={<Inbox />} />

              {/* Booking */}
              <Route path="/listings/:listingId/request" element={<Booking />} />
              <Route path="/booking-requests" element={<BookingRequests />} />
              <Route path="/bookings/:bookingId" element={<BookingDetails />} />
              <Route path="/bookings/:bookingId/extension" element={<Extensions />} />
              <Route path="/bookings/:bookingId/cancel" element={<Cancellation />} />

              {/* Pickup and return */}
              <Route path="/handoff/:rentalId" element={<PickupReturn />} />

              {/* Profile */}
              <Route path="/profile" element={<Profile />} />

              {/* Reporting */}
              <Route path="/report" element={<Report />} />
              <Route path="/report/submitted/:reportId" element={<ReportSubmitted />} />

              {/* Reviews */}
              <Route path="/bookings/:bookingId/review" element={<ReviewParticipant />} />

              {/* Notifications */}
              <Route path="/notifications" element={<Notifications />} />

              {/* Requests */}
              <Route path="/requests" element={<ItemRequests />} />
              <Route path="/requests-board" element={<RequestsBoard />} />

              <Route path="/renter-dashboard" element={<RenterDashboard />} />
            </Route>
          </Route>

          {/* Public browsing does not depend on private account data or session restoration. */}
          <Route path="/users/:userId/reputation" element={<Reputation />} />
          <Route path="/browse" element={<Browse />} />
          <Route path="/browse/:id" element={<ItemDetails />} />

          {/* Public community rules */}
          <Route path="/community-rules" element={<CommunityRules />} />
          <Route path="*" element={<main className="ds-page"><h1 className="ds-heading">Page not found</h1><p>This page may have moved.</p><Link className="ds-button ds-button--primary" to="/browse">Browse items</Link></main>} />
        </Route>
      </Routes>
      </PageContent>
    </BrowserRouter>
  )
}

export default App
