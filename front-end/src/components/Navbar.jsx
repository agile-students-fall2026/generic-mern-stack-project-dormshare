import { useContext } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AuthContext } from '../context/AuthContext'
import { useUnreadActivity } from '../context/useUnreadActivity.js'
import { badgeCount } from '../services/unreadActivity.js'
import Icon from './Icon.jsx'
import { returnPathOf, safeReturnPath } from '../context/returnTo.js'
import { navigationState } from './navigationState.js'
import './Navbar.css'

const browse = { label: 'Browse', to: '/browse', icon: 'browse' }
const requests = { label: 'Requests', to: '/requests-board', icon: 'requests' }
const rentals = { label: 'Activity', to: '/renter-dashboard', icon: 'rentals' }
const messages = { label: 'Messages', to: '/inbox', icon: 'messages' }
const profile = { label: 'Profile', to: '/profile', icon: 'profile' }
const notifications = { label: 'Notifications', to: '/notifications', icon: 'bell' }
const list = { label: 'List', to: '/listings/new', icon: 'plus' }
const desktopEntries = [browse, requests, rentals, messages, profile]
const mobileEntries = [browse, requests, list, messages, profile]

function NavigationLink({ entry, className = '', showIcon = false, iconOnly = false, unreadCount = 0, children }) {
  const { pathname } = useLocation()
  const current = pathname === entry.to
    ? 'page'
    : entry === browse && (pathname.startsWith('/browse/') || /^\/listings\/[^/]+\/request$/.test(pathname))
      ? 'location'
      : entry === requests && ['/requests', '/quick-borrow'].includes(pathname)
        ? 'location'
        : entry === rentals && (['/owner-dashboard', '/booking-requests'].includes(pathname) || pathname.startsWith('/bookings/') || pathname.startsWith('/handoff/'))
          ? 'location'
          : entry === profile && pathname === '/setup-profile'
            ? 'location'
            : entry === list && pathname === '/listings'
              ? 'location'
              : undefined

  const unreadLabel = entry === messages ? 'conversation' : 'notification'
  const label = unreadCount > 0
    ? `${entry.label}, ${unreadCount} unread ${unreadLabel}${unreadCount === 1 ? '' : 's'}`
    : iconOnly ? entry.label : undefined
  const badge = unreadCount > 0 && <span className="ds-navbar-badge" aria-hidden="true">{badgeCount(unreadCount)}</span>

  return (
    <Link
      to={entry.to}
      className={`ds-navbar-link ${className}`.trim()}
      aria-current={current}
      aria-label={iconOnly ? label : undefined}
    >
      {(showIcon || iconOnly) && <span className="ds-navbar-icon"><Icon name={entry.icon} />{badge}</span>}
      {!iconOnly && <span>{children || entry.label}</span>}
      {!showIcon && !iconOnly && badge}
      {!iconOnly && unreadCount > 0 && <span className="ds-navbar-unread-text">, {unreadCount} unread {unreadLabel}{unreadCount === 1 ? '' : 's'}</span>}
    </Link>
  )
}

function Navbar() {
  const { currentUser, signOut, restoration } = useContext(AuthContext)
  const pending = navigationState(restoration, currentUser) === 'pending'
  const unread = useUnreadActivity(currentUser?.id)
  const navigate = useNavigate()
  const location = useLocation()
  const accountState = { from: safeReturnPath(returnPathOf(location)) ?? '/browse' }

  function handleSignOut() {
    signOut()
    navigate('/browse')
  }

  return (
    <>
      <header className="ds-navbar">
        <div className="ds-navbar-inner">
          {pending ? (
            <span className="ds-navbar-brand" aria-busy="true">DormShare</span>
          ) : (
            <Link to={currentUser ? '/browse' : '/'} className="ds-navbar-brand">
              DormShare
            </Link>
          )}

          {!currentUser && (
            <nav className="ds-guest-nav" aria-label="Main navigation">
              <NavigationLink entry={browse} />
              <Link className="ds-navbar-link" to="/login" state={accountState}>Sign in</Link>
              {!pending && <Link className="ds-button ds-button--primary" to="/signup" state={accountState}>Join DormShare</Link>}
            </nav>
          )}

          {currentUser && (
            <>
              <nav className="ds-desktop-nav" aria-label="Desktop navigation">
                <div className="ds-navbar-destinations">
                  {desktopEntries.map((entry) => (
                    <NavigationLink key={entry.to} entry={entry} unreadCount={entry === messages ? unread.messages : 0} />
                  ))}
                </div>
                <div className="ds-navbar-actions">
                  <NavigationLink entry={notifications} iconOnly className="ds-navbar-bell" unreadCount={unread.notifications} />
                  <NavigationLink entry={list} showIcon className="ds-navbar-list">
                    List an item
                  </NavigationLink>
                  <button type="button" className="ds-navbar-signout" onClick={handleSignOut}>
                    Sign out
                  </button>
                </div>
              </nav>

              <nav className="ds-mobile-header-nav" aria-label="Mobile header actions">
                <NavigationLink entry={rentals} className="ds-navbar-rentals" />
                <NavigationLink entry={notifications} iconOnly className="ds-navbar-bell" unreadCount={unread.notifications} />
              </nav>
            </>
          )}
        </div>
      </header>

      {currentUser && (
        <nav className="ds-mobile-nav" aria-label="Mobile navigation">
          {mobileEntries.map((entry) => (
            <NavigationLink
              key={entry.to}
              entry={entry}
              showIcon
              unreadCount={entry === messages ? unread.messages : 0}
              className={entry === list ? 'ds-mobile-nav-list' : ''}
            />
          ))}
        </nav>
      )}
    </>
  )
}

export default Navbar
