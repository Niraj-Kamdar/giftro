// Page chrome shared by both sheets: boot sequence, ambient layers, top bar,
// cursor sheen. The only thing that differs is what's inside the grid.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Building2, Hexagon, Pencil, Terminal, User } from 'lucide-react'

export type SheetRoute = 'individual' | 'org'

export function Shell({
  route,
  onRoute,
  bootLines,
  subtitle,
  url,
  level,
  railText,
  children,
}: {
  route: SheetRoute
  onRoute: (r: SheetRoute) => void
  bootLines: string[]
  subtitle: string
  url: string
  level: number
  railText: string
  children: ReactNode
}) {
  const [booting, setBooting] = useState(true)
  const [line, setLine] = useState(0)
  const surface = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (line < bootLines.length) {
      const t = setTimeout(() => setLine((l) => l + 1), 170)
      return () => clearTimeout(t)
    }
    const t = setTimeout(() => setBooting(false), 360)
    return () => clearTimeout(t)
  }, [line, bootLines.length])

  const onMove = (e: React.MouseEvent) => {
    const el = surface.current
    if (!el) return
    const r = el.getBoundingClientRect()
    el.style.setProperty('--mx', `${e.clientX - r.left}px`)
    el.style.setProperty('--my', `${e.clientY - r.top}px`)
  }

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#04040a] text-white">
      {/* ambient — neutral. Colour is carried by the panels, not the page. */}
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="deco-grid absolute inset-0" />
        <div className="deco-scan absolute inset-0 opacity-50" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(255,255,255,0.055),transparent_55%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_20%,#04040a_92%)]" />
      </div>

      {booting && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center bg-[#04040a] ${
            line >= bootLines.length ? 'boot-out' : ''
          }`}
        >
          <div className="deco-scan absolute inset-0 opacity-60" />
          <div className="w-[24rem] font-data text-[11px] leading-relaxed text-aqua-500">
            {bootLines.slice(0, line).map((l) => (
              <div key={l}>{l}</div>
            ))}
            <span className="caret" />
          </div>
        </div>
      )}

      <header className="sticky top-0 z-30 border-b border-white/8 bg-[#05050b]/75 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1400px] items-center gap-4 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Hexagon className="h-5 w-5 text-aqua-500 drop-shadow-[0_0_8px_rgba(0,245,212,0.6)]" />
            <span className="font-display text-sm font-bold tracking-[0.32em] text-white">
              GIFTRO
            </span>
          </div>
          <span className="hidden h-4 w-px bg-white/15 sm:block" />
          <span className="hidden font-data text-[10px] tracking-[0.24em] text-white/40 sm:block">
            {subtitle}
          </span>

          <span className="flex-1" />

          {/* mockup-only: flip between the two sheet kinds */}
          <div className="cut-sm flex items-center gap-px overflow-hidden border border-white/12 bg-black/40 p-px">
            <RouteTab
              active={route === 'individual'}
              onClick={() => onRoute('individual')}
              icon={<User className="h-3 w-3" />}
              label="PERSON"
            />
            <RouteTab
              active={route === 'org'}
              onClick={() => onRoute('org')}
              icon={<Building2 className="h-3 w-3" />}
              label="ORG"
            />
          </div>

          <div className="hidden items-center gap-2 font-data text-[10px] text-white/45 lg:flex">
            {url}
          </div>
          <div className="flex items-center gap-1.5 font-data text-[10px] text-aqua-500">
            <span className="blip h-1.5 w-1.5 rounded-full bg-aqua-500 text-aqua-500" />
            LVL {level}
          </div>
          <button className="cut-sm slab flex items-center gap-1.5 px-2.5 py-1.5 font-display text-[10px] tracking-[0.2em] text-white/65 hover:text-white">
            <Pencil className="h-3 w-3" />
            <span className="hidden sm:inline">EDIT SHEET</span>
          </button>
        </div>
      </header>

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

        <div className="pointer-events-none absolute left-0 top-24 hidden xl:block">
          <div className="flex flex-col items-center gap-3">
            <span className="h-16 w-px bg-gradient-to-b from-transparent to-aqua-500/50" />
            <span
              className="font-data text-[10px] tracking-[0.4em] text-white/25"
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

        <div className="relative grid grid-cols-1 gap-3 lg:grid-cols-12">{children}</div>

        <footer className="mt-6 flex items-center justify-center gap-2 pb-10 font-data text-[10px] tracking-[0.24em] text-white/25">
          <Terminal className="h-3 w-3" />
          FORGED WITH GIFTRO
        </footer>
      </div>
    </div>
  )
}

function RouteTab({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean
  onClick: () => void
  icon: ReactNode
  label: string
}) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-1.5 px-2.5 py-1 font-display text-[10px] tracking-[0.2em] transition ${
        active
          ? 'bg-aqua-500/15 text-aqua-500'
          : 'text-white/40 hover:bg-white/5 hover:text-white/70'
      }`}
    >
      {icon}
      <span className="hidden sm:inline">{label}</span>
    </button>
  )
}
