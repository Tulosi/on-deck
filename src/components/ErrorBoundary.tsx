// Catches a crash while a page draws, so one bad row of data doesn't blank the whole app. Around the page area it
// leaves the navigation in place; around everything it is the last resort (plain, no router needed).
import { Component, type ErrorInfo, type ReactNode } from 'react'

type Props = {
  children: ReactNode
  /** Changing this (the address) clears the error, so moving to another page recovers. */ resetKey?: string
  scope?: 'page' | 'app'
}

export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('On Deck crashed while drawing a page', error, info.componentStack)
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null })
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div role="alert" className="mx-auto max-w-sm py-16 text-center">
        <p className="text-fg">Something went wrong drawing this page.</p>
        <p className="mt-1 text-sm text-muted">Your library is safe. Reloading usually clears it.</p>
        <div className="mt-4 flex justify-center gap-3 text-sm">
          <button type="button" onClick={() => location.reload()} className="rounded-lg bg-accent px-3 py-2 font-medium text-accent-fg">
            Reload
          </button>
          {this.props.scope === 'app' ? (
            <a href={import.meta.env.BASE_URL} className="rounded-lg border border-line px-3 py-2 text-fg">
              Go home
            </a>
          ) : (
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="rounded-lg border border-line px-3 py-2 text-fg"
            >
              Try again
            </button>
          )}
        </div>
      </div>
    )
  }
}
