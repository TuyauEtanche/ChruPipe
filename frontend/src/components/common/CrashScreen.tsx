/**
 * Shown when drawing the app fails: React then removes the whole page, which left a black screen with nothing to tap
 * (#284). It uses nothing of the app, which may be what failed.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { musicLog } from '../../player/diagnostics'

const firstLines = (text: string | null | undefined, count: number) =>
  (text ?? '').split('\n').map(line => line.trim()).filter(Boolean).slice(0, count).join(' | ')

export default class CrashScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    musicLog('page crashed', {
      page: window.location.pathname,
      error: String(error).slice(0, 300),
      in: firstLines(info.componentStack, 4),
      stack: firstLines((error as Error | null)?.stack, 6),
    })
    // Still an uncaught error to the browser, which is how the e2e tests notice it
    window.reportError?.(error)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="flex h-app flex-col items-center justify-center gap-4 bg-surface p-6 text-center text-primary">
        <h1 className="text-lg font-semibold">Something went wrong</h1>
        <p className="max-w-sm text-sm text-neutral-400">
          StaveCast had a problem and had to stop. Reload to go on.
        </p>
        <div className="flex gap-2">
          {/* The Home Screen app has no address bar to leave a page that keeps failing */}
          <button type="button" className="btn-secondary" onClick={() => window.location.assign('/')}>Go to Home</button>
          <button type="button" className="btn-primary" onClick={() => window.location.reload()}>Reload</button>
        </div>
      </div>
    )
  }
}
