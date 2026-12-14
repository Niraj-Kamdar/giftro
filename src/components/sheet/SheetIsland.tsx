// The sheet island: the public sheet, plus the boundary that keeps one bad
// render from blanking the whole page (X-152).
//
// A separate entry component rather than wrapping <Sheet> in [handle].astro,
// because Astro islands cannot nest: putting a client:load boundary around a
// client:load Sheet would make the boundary the island and leave the Sheet a
// server-only child that never hydrates. One island, one entry component.

import { ErrorBoundary, ErrorState } from '../ui/ErrorBoundary'
import { Sheet } from './Sheet'

type SheetProps = Parameters<typeof Sheet>[0]

export function SheetIsland(props: SheetProps) {
  return (
    <ErrorBoundary
      label="sheet"
      fallback={({ error, reset }) => (
        <ErrorState
          title="THE SHEET DID NOT RENDER"
          message="Your giftro is safe on the server. This is a display error in the page around it."
          error={error}
          onRetry={reset}
        />
      )}
    >
      <Sheet {...props} />
    </ErrorBoundary>
  )
}
