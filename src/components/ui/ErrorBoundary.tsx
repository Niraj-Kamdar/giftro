// The last line of defence for an island (X-152).
//
// An uncaught render error in a React island unmounts the whole island and
// leaves a blank rectangle in the page -- the failure looks exactly like a
// page that never loaded. A boundary keeps the rest of the document alive and
// gives the person a way out: try the render again, or reload.
//
// It must be a class: there is no hook equivalent of componentDidCatch, and
// pretending otherwise with an effect would catch nothing.

import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle } from '../icons'
import { PrimaryButton, SecondaryButton } from '../forms/controls'

export type BoundaryFallback = { error: Error; reset: () => void }

type Props = {
  children: ReactNode
  /** Shown in the console line, so a logged error names its island. */
  label?: string
  fallback?: (state: BoundaryFallback) => ReactNode
}

type State = { error: Error | null }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // No error tracker is wired up yet (X-115); the console is the one place
    // this is visible, and the component stack is what makes it diagnosable.
    console.error(`[giftro:${this.props.label ?? 'island'}]`, error, info.componentStack)
  }

  reset = (): void => this.setState({ error: null })

  render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    if (this.props.fallback) return this.props.fallback({ error, reset: this.reset })
    return <ErrorState error={error} onRetry={this.reset} />
  }
}

/**
 * The default fallback, also usable on its own (a fetch failed, a route is
 * missing). Recovery first, apology second: TRY AGAIN is the primary action,
 * and RELOAD is there for the case where the island's state is what is broken.
 */
export function ErrorState({
  title = 'SOMETHING BROKE',
  message = 'This part of the page hit an error. The rest of Giftro is fine.',
  error,
  onRetry,
  retryLabel = 'TRY AGAIN',
}: {
  title?: string
  message?: string
  error?: Error | null
  onRetry?: () => void
  retryLabel?: string
}) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      <AlertTriangle className="h-5 w-5 text-banana-500" aria-hidden />
      <p className="font-display text-[10px] tracking-[0.18em] text-white/70">{title}</p>
      <p className="max-w-[22rem] font-data text-[10px] leading-relaxed text-white/55">
        {message}
      </p>
      {error?.message && (
        <p className="max-w-[22rem] break-words font-data text-[9px] leading-relaxed text-white/35">
          {error.message}
        </p>
      )}
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        {onRetry && <PrimaryButton onClick={onRetry}>{retryLabel}</PrimaryButton>}
        <SecondaryButton onClick={() => window.location.reload()}>RELOAD</SecondaryButton>
      </div>
    </div>
  )
}
