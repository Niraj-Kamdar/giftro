// Renders into `document.body`, for the two overlays that must not be
// contained by whatever rendered them.
//
// `position: fixed` is only relative to the viewport when no ancestor is a
// containing block for it — and `backdrop-filter` makes one. Every header in
// the app is `backdrop-blur-md`, and the account control lives in all of them,
// so a modal opened from that control would otherwise be clipped into the
// header strip instead of covering the page.

import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

export function Portal({ children }: { children: ReactNode }) {
  // No hydration hazard in reading `document` during render: both overlays
  // only ever open on a click, which cannot happen before hydration, so the
  // server and the first client render agree that there is nothing here.
  if (typeof document === 'undefined') return null
  return createPortal(children, document.body)
}
