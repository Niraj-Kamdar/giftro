// Giftro signing its name: the mark, then the word.
//
// The mark is the same file the favicon points at, so the logo lives in one
// place and a rebrand is a file swap rather than a grep. It is an `<img>` and
// not an inlined path because the original is multi-colour artwork — tracing it
// into a one-colour icon would be a redraw of the logo rather than a use of it.
//
// Every header rendered a lucide `Hexagon` before this, which is to say the
// product shipped under a placeholder that was never anyone's logo.
//
// Rendered by Astro pages with no client directive, so on `/`, `/admin` and the
// 404 it costs no JavaScript at all.

export function Wordmark({
  className = '',
  /** Both header sizes in use; the marks stays square either way. */
  mark = 'h-5 w-5',
  muted = false,
}: {
  className?: string
  mark?: string
  muted?: boolean
}) {
  return (
    <span className={`flex items-center gap-2.5 ${className}`}>
      <img
        src="/giftro.svg"
        alt=""
        aria-hidden
        width={20}
        height={20}
        className={`${mark} shrink-0 drop-shadow-[0_0_8px_rgba(254,228,64,0.35)]`}
      />
      <span
        className={`font-display text-sm font-bold tracking-[0.2em] sm:tracking-[0.32em] ${
          muted ? 'text-white/70 transition group-hover:text-white' : 'text-white'
        }`}
      >
        GIFTRO
      </span>
    </span>
  )
}
