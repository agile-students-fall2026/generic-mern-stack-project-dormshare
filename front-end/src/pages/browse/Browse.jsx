import { useContext, useEffect, useState } from 'react'
import ListingCard from '../../components/ListingCard'
import { SavedItemsStatus } from '../../components/SaveListingButton.jsx'
import { listingCategories } from '../../data/options.js'
import { searchListings } from '../../services/publicListings.js'
import { Link, useSearchParams } from 'react-router-dom'
import { AuthContext } from '../../context/AuthContext'
import Icon from '../../components/Icon.jsx'
import './browse.css'

function Browse() {
  const { currentUser } = useContext(AuthContext)
  const [params, setParams] = useSearchParams()
  const search = params.get('search') ?? ''
  const requestedCategory = params.get('category')
  const category = listingCategories.includes(requestedCategory) ? requestedCategory : 'All'
  const requestedSort = params.get('sort')
  const sort = ['price-asc', 'price-desc', 'title'].includes(requestedSort) ? requestedSort : ''

  function updateFilter(name, value) {
    setParams((current) => {
      const next = new URLSearchParams(current)
      if (value && value !== 'All') next.set(name, value)
      else next.delete(name)
      return next
    }, { replace: true })
  }

  const searchText = search.trim()

  function resetFilters() {
    setParams({})
  }

  return (
    <main className="ds-page ds-discovery">
      <header className="ds-discovery-header">
        <div>
          <h1 className="ds-heading">Listings</h1>
          <p className="ds-page-intro">Find something to borrow from your community.</p>
        </div>
        <Link className="ds-text-link" to={currentUser ? '/renter-dashboard' : '/login'} state={currentUser ? undefined : { from: '/renter-dashboard' }}>
          <Icon name="rentals" />
          {currentUser ? 'Your activity and saved items' : 'Sign in to save and borrow'}
        </Link>
      </header>

      <section className="ds-discovery-filters" aria-label="Filter and sort listings">
        <label className="ds-search-field">
          Search items
          <span className="ds-search-input">
            <Icon name="search" />
            <input
              className="ds-field"
              type="search"
              placeholder="Search by name or description"
              value={search}
              maxLength={200}
              onChange={(event) => updateFilter('search', event.target.value)}
            />
          </span>
        </label>

        <div className="ds-discovery-control">
          <label htmlFor="listing-category">Category</label>
          <select
            id="listing-category"
            className="ds-field"
            value={category}
            onChange={(event) => updateFilter('category', event.target.value)}
          >
            <option value="All">All categories</option>
            {listingCategories.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>

        <div className="ds-discovery-control">
          <label htmlFor="listing-sort">Sort by</label>
          <select id="listing-sort" className="ds-field" value={sort} onChange={(event) => updateFilter('sort', event.target.value)}>
            <option value="">Recently added</option>
            <option value="price-asc">Price: low to high</option>
            <option value="price-desc">Price: high to low</option>
            <option value="title">Name: A to Z</option>
          </select>
        </div>

        <button className="ds-button ds-button--secondary" type="button" onClick={resetFilters}>
          Clear filters
        </button>
      </section>

      <SavedItemsStatus />
      <ListingResults
        key={JSON.stringify([searchText, category])}
        search={searchText}
        category={category === 'All' ? '' : category}
        sort={sort}
        onClear={resetFilters}
      />
    </main>
  )
}

function ListingResults({ search, category, sort, onClear }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)
  const hasFilters = Boolean(search || category)

  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    const timer = setTimeout(() => {
      searchListings({ search, category, signal }).then(
        (listings) => { if (!signal.aborted) setResult({ listings }) },
        (error) => { if (!signal.aborted) setResult({ error: error.message }) },
      )
    }, search ? 200 : 0)
    return () => {
      request.abort()
      clearTimeout(timer)
    }
  }, [search, category, attempt])

  if (!result) return (
    <section aria-busy="true">
      <p className="ds-status" role="status">Loading listings...</p>
      <div className="ds-catalog-skeleton" aria-hidden="true">
        {[0, 1, 2, 3].map((item) => <div className="ds-skeleton-item" key={item}><span /><span /><span /></div>)}
      </div>
    </section>
  )

  if (result.error) {
    return (
      <section className="ds-feedback ds-feedback--error">
        <p role="alert">Could not load listings. {result.error}</p>
        <button className="ds-button ds-button--secondary" type="button" onClick={() => {
          setResult(null)
          setAttempt((value) => value + 1)
        }}>Try again</button>
      </section>
    )
  }

  const listings = [...result.listings]
  if (!sort) listings.sort((a, b) => b.id - a.id)
  if (sort === 'price-asc') listings.sort((a, b) => a.price - b.price)
  if (sort === 'price-desc') listings.sort((a, b) => b.price - a.price)
  if (sort === 'title') listings.sort((a, b) => a.title.localeCompare(b.title))
  return (
    <>
      <p className="ds-result-count" aria-live="polite">{listings.length} {listings.length === 1 ? 'item' : 'items'} found</p>
      {listings.length > 0 ? (
        <div className="ds-catalog-grid">
          {listings.map((listing) => (
            <ListingCard key={listing.id} listing={listing} />
          ))}
        </div>
      ) : (
        <section className="ds-feedback ds-empty-state">
          <Icon name="search" size={28} />
          <h2>{hasFilters ? 'No items found' : 'No items available yet'}</h2>
          <p>{hasFilters ? 'Try another search or clear your filters.' : 'Check back soon, or share an item of your own.'}</p>
          {hasFilters ? (
            <button className="ds-button ds-button--primary" type="button" onClick={onClear}>Show all items</button>
          ) : (
            <Link className="ds-button ds-button--primary" to="/listings/new">List an item</Link>
          )}
        </section>
      )}
    </>
  )
}

export default Browse
