import { Component, ErrorInfo, ReactNode } from 'react'

/** Without a boundary, any render-time error unmounts the whole tree and
 *  leaves a blank page with no way back — the user's only escape is clearing
 *  site data. This shows what happened and offers a real recovery, including
 *  dropping caches and the service worker, which is what "clear site data"
 *  was really doing. */
export default class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Dashboard crashed:', error, info.componentStack)
  }

  reset = async () => {
    try {
      const regs = await navigator.serviceWorker?.getRegistrations?.()
      await Promise.all((regs || []).map((r) => r.unregister()))
      const keys = await caches?.keys?.()
      await Promise.all((keys || []).map((k) => caches.delete(k)))
      // Drop our own cached query results, but keep the auth session so this
      // does not silently sign the owner out.
      Object.keys(localStorage)
        .filter((k) => k.startsWith('live:'))
        .forEach((k) => localStorage.removeItem(k))
    } catch {
      /* best effort */
    }
    location.replace('/')
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="login-wrap">
        <div className="card login-card">
          <h2 style={{ margin: '0 0 6px', fontSize: 19 }}>Something broke</h2>
          <p className="muted" style={{ marginTop: 0, fontSize: 14 }}>
            The app hit an unexpected error. Reloading usually fixes it.
          </p>
          <code
            className="mono"
            style={{ display: 'block', margin: '12px 0 16px', fontSize: 12, wordBreak: 'break-word' }}
          >
            {this.state.error.message}
          </code>
          <button className="btn block" onClick={() => location.reload()}>
            Reload
          </button>
          <button
            className="btn ghost block"
            style={{ marginTop: 8 }}
            onClick={this.reset}
          >
            Clear cache and restart
          </button>
        </div>
      </div>
    )
  }
}
