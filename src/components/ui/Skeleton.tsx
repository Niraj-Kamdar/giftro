// The loading placeholder, one shape everywhere (X-131).
//
// A skeleton is not decoration: it holds the layout still while the answer is
// in flight, so the page does not jump when it lands, and it says "this part is
// coming" where a spinner only says "something is happening". The blocks are
// `aria-hidden` by default because they carry no information a screen reader
// should read out; pass `label` when the whole region is the loading state and
// there is nothing else to announce.
//
// The shimmer is CSS (`.skeleton` in index.css), and the global reduced-motion
// rule turns it into a static block.

type SkeletonProps = {
  /** Sizing and shape, e.g. `h-4 w-40` or `h-11 w-11`. */
  className?: string
  /** Announced text when this block *is* the loading state. */
  label?: string
}

export function Skeleton({ className = '', label }: SkeletonProps) {
  return (
    <span
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`skeleton block ${className}`}
    />
  )
}

/** A paragraph of bars: full width, then a short last line. */
export function SkeletonText({ lines = 3, className = '' }: { lines?: number; className?: string }) {
  return (
    <span className={`block space-y-2 ${className}`} aria-hidden>
      {Array.from({ length: lines }, (_, index) => (
        <span
          key={index}
          className={`skeleton block h-3 ${index === lines - 1 ? 'w-2/3' : 'w-full'}`}
        />
      ))}
    </span>
  )
}

/** A list of result rows: a square mark and two lines each. */
export function SkeletonRows({
  rows = 3,
  className = '',
}: {
  rows?: number
  className?: string
}) {
  return (
    <span className={`block space-y-2 ${className}`} aria-hidden>
      {Array.from({ length: rows }, (_, index) => (
        <span key={index} className="flex items-center gap-3 px-1 py-1.5">
          <span className="skeleton block h-9 w-9 shrink-0" />
          <span className="block min-w-0 flex-1 space-y-1.5">
            <span className="skeleton block h-3 w-1/3" />
            <span className="skeleton block h-2.5 w-2/3" />
          </span>
        </span>
      ))}
    </span>
  )
}
