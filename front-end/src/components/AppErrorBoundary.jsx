import { Component, createRef } from 'react'
import './AppErrorBoundary.css'

// Keep unexpected render failures recoverable without exposing private details.
class AppErrorBoundary extends Component {
  state = { failed: false }
  heading = createRef()

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch() {
    document.title = 'Page error | DormShare'
    this.heading.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }

  render() {
    if (!this.state.failed) return this.props.children

    return (
      <main className="ds-page ds-app-error">
        <p className="ds-app-error-brand">DormShare</p>
        <h1 className="ds-heading" ref={this.heading} tabIndex={-1}>This page could not be displayed</h1>
        <p>Something went wrong while showing this page. Reload to try again, or return to the marketplace.</p>
        <div className="ds-app-error-actions">
          <button className="ds-button ds-button--primary" type="button" onClick={() => window.location.reload()}>Reload page</button>
          <a className="ds-button ds-button--secondary" href="/browse">Browse items</a>
        </div>
      </main>
    )
  }
}

export default AppErrorBoundary
