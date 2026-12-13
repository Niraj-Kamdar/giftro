// F-140: the manual half of the high-contrast theme.
//
// The CSS half lives in index.css and responds to `prefers-contrast: more` on
// its own. This button is for the people whose OS setting is not the one they
// want on this site: it flips `data-contrast` on <html> and remembers the
// choice. An inline script in Base.astro applies the stored value before
// first paint, so there is no flash of the wrong theme.
//
// Nothing here is stored server-side, and nothing touches the sheet's
// appearance JSON: contrast is a reading aid for the whole site, not part of a
// profile.

import { useEffect, useState } from 'react'

export const CONTRAST_STORAGE_KEY = 'giftro.contrast.v1'

export function ContrastToggle() {
  const [high, setHigh] = useState(false)

  // Mount is when the document's real state becomes readable. Deferred so the
  // first render is never a state write in an effect.
  useEffect(() => {
    if (document.documentElement.dataset.contrast === 'high') {
      void Promise.resolve().then(() => setHigh(true))
    }
  }, [])

  const toggle = () => {
    const next = !high
    document.documentElement.dataset.contrast = next ? 'high' : 'default'
    try {
      localStorage.setItem(CONTRAST_STORAGE_KEY, next ? 'high' : 'default')
    } catch {
      // Storage blocked: the choice still applies for this page view.
    }
    setHigh(next)
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={high}
      aria-label="High contrast"
      title="High contrast"
      className={`cut-sm flex h-11 w-11 items-center justify-center border bg-black/60 text-[15px] backdrop-blur transition ${
        high
          ? 'border-aqua-500/50 text-aqua-500'
          : 'border-white/10 text-white/55 hover:border-white/25 hover:text-white'
      }`}
    >
      ◐
    </button>
  )
}
