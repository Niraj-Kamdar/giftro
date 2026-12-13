// The design loop at /preview. The individual sheet is now the real component
// fed by fixture records, so what you see here is what a D1 row renders as.
// The org sheet is still an exploration — members, events and issuance have no
// columns behind them yet — so it keeps its own placeholder module.

import { useEffect, useState, type ReactNode } from 'react'
import { Building2, User } from '../components/icons'
import { Sheet } from '../components/sheet/Sheet'
import { fixtureProfile, fixtureQuests } from './fixture'
import { OrgSheet } from './OrgSheet'

type SheetRoute = 'individual' | 'org'

function readHash(): SheetRoute {
  return window.location.hash === '#org' ? 'org' : 'individual'
}

export function Mockup() {
  const [route, setRoute] = useState<SheetRoute>(readHash)

  useEffect(() => {
    const onHash = () => setRoute(readHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const go = (next: SheetRoute) => {
    window.location.hash = next === 'org' ? '#org' : ''
    setRoute(next)
  }

  // Injected into the real Shell's `nav` slot rather than baked into it — the
  // switcher is a mockup concern and has no business on a live sheet.
  const nav = (
    <div className="cut-sm flex items-center gap-px overflow-hidden border border-white/12 bg-black/40 p-px">
      <RouteTab
        active={route === 'individual'}
        onClick={() => go('individual')}
        icon={<User className="h-3 w-3" />}
        label="PERSON"
      />
      <RouteTab
        active={route === 'org'}
        onClick={() => go('org')}
        icon={<Building2 className="h-3 w-3" />}
        label="ORG"
      />
    </div>
  )

  return route === 'org' ? (
    <OrgSheet nav={nav} />
  ) : (
    <Sheet profile={fixtureProfile} quests={fixtureQuests} nav={nav} />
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
      type="button"
      onClick={onClick}
      className={`flex min-h-11 min-w-11 items-center justify-center gap-1.5 px-2.5 py-1 font-display text-[10px] tracking-[0.2em] transition ${
        active
          ? 'bg-aqua-500/15 text-aqua-500'
          : 'text-white/55 hover:bg-white/5 hover:text-white/70'
      }`}
    >
      {icon}
      <span className="hidden sm:inline">{label}</span>
    </button>
  )
}
