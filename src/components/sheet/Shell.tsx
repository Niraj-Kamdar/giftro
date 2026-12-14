// Page chrome for a sheet: ambient layers, top bar, cursor sheen. Everything
// specific to a profile arrives as props — the only thing that differs between
// sheet kinds is what goes in the grid.
//
// There used to be a boot sequence here: a fixed, opaque overlay that started
// visible and ticked through four lines before revealing the page. It cost
// every visitor about a second, and because it rendered during SSR with zero
// lines in it, the first thing a shared link showed was a black rectangle over
// a sheet that had already arrived. Worst exactly where the product lives — a
// link pasted into Discord is opened by first-time visitors. Removed.

import { useRef, type CSSProperties, type ReactNode } from 'react'
import { Pencil, Terminal } from '../icons'
import { Wordmark } from '../Wordmark'
import { SupportLinks } from '../SupportLinks'
import { AccountControl } from '../account/AccountControl'
import { SearchBox } from '../search/SearchBox'
import { appearanceVars, DEFAULT_APPEARANCE, type Appearance } from '../../lib/sheet/appearance'

export function Shell({
  url,
  level,
  railText,
  editHref,
  nav,
  appearance = DEFAULT_APPEARANCE,
  chrome = true,
  children,
}: {
  url: string
  level: number
  railText: string
  /** Omitted on surfaces that are not editable, which hides the button. */
  editHref?: string
  /** Extra controls for the top bar. The mockup uses this for its sheet switcher. */
  nav?: ReactNode
  /** Theme, accent, layout and type scale. Defaults to the stock sheet. */
  appearance?: Appearance
  /** `false` drops the header and footer, for a preview inside another page. */
  chrome?: boolean
  children: ReactNode
}) {
  const surface = useRef<HTMLDivElement>(null)

  const onMove = (e: React.MouseEvent) => {
    const el = surface.current
    if (!el) return
    const r = el.getBoundingClientRect()
    el.style.setProperty('--mx', `${e.clientX - r.left}px`)
    el.style.setProperty('--my', `${e.clientY - r.top}px`)
  }

  return (
    <div
      className="sheet-surface relative min-h-screen overflow-x-hidden text-white"
      data-sheet-theme={appearance.theme}
      data-layout={appearance.layout}
      data-type={appearance.typography}
      style={appearanceVars(appearance) as CSSProperties}
    >
      {/* ambient — neutral. Colour is carried by the panels, not the page. */}
      <div className="pointer-events-none fixed inset-0 z-0" data-print-hide>
        <div className="deco-grid absolute inset-0" />
        <div className="deco-scan absolute inset-0 opacity-50" />
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse at 50% 0%, var(--sheet-glow, rgba(255,255,255,0.055)), transparent 55%)',
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse at center, transparent 20%, var(--sheet-backdrop, #04040a) 92%)',
          }}
        />
      </div>

      {chrome && (
        <header className="sticky top-0 z-30 border-b border-white/8 bg-[#05050b]/75 backdrop-blur-md" data-print-hide>
          <div className="mx-auto flex max-w-[1400px] items-center gap-2 px-3 py-2 sm:gap-3 sm:px-4">
            <a href="/" className="flex min-h-11 shrink-0 items-center">
              <Wordmark />
            </a>
            <span className="hidden h-4 w-px shrink-0 bg-white/15 md:block" />

            {/* A sheet is somewhere people arrive from a pasted link, so it is
                also where they are most likely to want somebody else's — the
                search box belongs here, not only on /app. It takes the whole
                middle of the bar; hidden on phones, where there is no room. */}
            <div className="hidden min-w-0 flex-1 md:block">
              <SearchBox halo={false} placeholder="find another giftro" />
            </div>
            <span className="flex-1 md:hidden" />

            {/* Everything actionable sits together at the inline end. */}
            <div className="flex shrink-0 items-center gap-2">
              {nav}

              <div className="hidden items-center gap-2 font-data text-[10px] text-white/55 2xl:flex">
                {url}
              </div>
              <div className="hidden items-center gap-1.5 font-data text-[10px] text-aqua-500 sm:flex">
                <span className="blip h-1.5 w-1.5 rounded-full bg-aqua-500 text-aqua-500" />
                LVL {level}
              </div>
              {editHref && (
                <a
                  href={editHref}
                  className="cut-sm slab flex min-h-11 items-center gap-1.5 px-2.5 py-1.5 font-display text-[10px] tracking-[0.2em] text-white/65 hover:text-white"
                >
                  <Pencil className="h-3 w-3" />
                  <span className="hidden lg:inline">EDIT GIFTRO</span>
                </a>
              )}
              <AccountControl />
            </div>
          </div>
        </header>
      )}

      <div
        ref={surface}
        onMouseMove={onMove}
        className="relative z-10 mx-auto max-w-[1400px] px-4 py-6 md:px-8"
      >
        <div
          className="pointer-events-none absolute inset-0 z-20"
          style={{
            background:
              'radial-gradient(520px circle at var(--mx, 50%) var(--my, 20%), rgba(255,255,255,0.045), transparent 65%)',
          }}
        />

        <div className="pointer-events-none absolute start-0 top-24 hidden xl:block">
          <div className="flex flex-col items-center gap-3">
            <span className="h-16 w-px bg-gradient-to-b from-transparent to-aqua-500/50" />
            <span
              className="font-data text-[10px] tracking-[0.4em] text-white/55"
              style={{ writingMode: 'vertical-rl' }}
            >
              {railText}
            </span>
            <span className="h-24 w-px bg-gradient-to-b from-aqua-500/50 via-lavender-500/30 to-transparent" />
            <div className="flex flex-col gap-1">
              {Array.from({ length: 8 }, (_, i) => (
                <span
                  key={i}
                  className="h-px bg-white/20"
                  style={{ width: `${6 + ((i * 7) % 14)}px` }}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="sheet-grid relative grid grid-cols-1 lg:grid-cols-12">{children}</div>

        {chrome && (
          <footer className="mt-6 flex flex-col items-center gap-3 pb-10" data-print-hide>
            <div className="flex items-center gap-2 font-data text-[10px] tracking-[0.24em] text-white/55">
              <Terminal className="h-3 w-3" />
              <a href="/" className="inline-flex min-h-11 items-center transition hover:text-white/50">
                FORGED WITH GIFTRO
              </a>
            </div>
            <SupportLinks />
          </footer>
        )}
      </div>
    </div>
  )
}
