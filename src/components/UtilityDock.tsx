// The floating controls every page shares: install, contrast, shortcuts and
// feedback, one column in the bottom corner at the inline end (`end-3`), so it
// flips to the other side under RTL.
//
// One island rather than one per control, and wallet-free on purpose: it is
// mounted from Base.astro, so it sits on every page including the sheet, and
// anything it imported would be on the critical path of all of them. The
// pieces are separate components so each keeps its own state, tests and copy.

import { ContrastToggle } from './ContrastToggle'
import { FeedbackWidget } from './FeedbackWidget'
import { PwaInstall } from './PwaInstall'
import { ShortcutsHelp } from './ShortcutsHelp'

export function UtilityDock() {
  return (
    <aside
      aria-label="Page tools"
      className="pointer-events-none fixed end-3 bottom-3 z-40 flex flex-col items-end gap-2 print:hidden"
    >
      <div className="pointer-events-auto flex flex-col items-end gap-2">
        <PwaInstall />
        <div className="flex items-center gap-2">
          <ContrastToggle />
          <ShortcutsHelp />
        </div>
        <FeedbackWidget />
      </div>
    </aside>
  )
}
