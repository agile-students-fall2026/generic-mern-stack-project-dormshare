
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import '../../styles/accounts.css'
import './welcome.css'

function Welcome() {
  const [search, setSearch] = useState('')
  const navigate = useNavigate()

  function searchMarketplace(event) {
    event.preventDefault()
    const query = search.trim()
    const params = new URLSearchParams(query ? { search: query } : {})
    navigate(`/browse${params.size ? `?${params}` : ''}`)
  }

  return (
    <main className="ds-page ds-account ds-welcome">
      <div className="ds-welcome-intro">
        <p className="ds-welcome-eyebrow">Everyday items, shared locally</p>
        <h1 className="ds-heading">Borrow what you need. Share what you have.</h1>
        <p>Find everyday items for a short time, or offer something you own.</p>
        <form className="ds-welcome-search" role="search" aria-label="Search the marketplace" onSubmit={searchMarketplace}>
          <label htmlFor="welcome-search">What do you need?</label>
          <div className="ds-welcome-search-row">
            <input id="welcome-search" className="ds-field" type="search" maxLength={200} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Try a projector, drill or desk lamp" />
            <button className="ds-button ds-button--primary" type="submit">Search items</button>
          </div>
        </form>
        <Link className="ds-text-link" to="/browse">Browse items</Link>
      </div>
      <section className="ds-account-surface" aria-labelledby="welcome-account-heading">
        <h2 id="welcome-account-heading">Get started</h2>
        <p>Explore freely. Join when you are ready to request an item, message an owner or share something of your own.</p>
        <nav className="ds-welcome-actions" aria-label="Account">
          <Link className="ds-button ds-button--secondary" to="/signup">Create an account</Link>
          <Link className="ds-button ds-button--secondary" to="/login">Sign in</Link>
        </nav>
        <p className="ds-account-help ds-welcome-note">Create an account with your email, then verify it before signing in.</p>
      </section>
      <section className="ds-welcome-how" aria-labelledby="welcome-how-heading">
        <h2 id="welcome-how-heading">From finding it to returning it</h2>
        <ol>
          <li><strong>Find a useful item</strong><p>Browse the marketplace and check dates. Post a request if you cannot find what you need.</p></li>
          <li><strong>Agree on the details</strong><p>Sign in to message the owner, send a request and keep the rental terms in one place.</p></li>
          <li><strong>Pick up and return</strong><p>Record the handoff and return, then leave a review after the exchange.</p></li>
        </ol>
      </section>
    </main>
  )
}

export default Welcome
