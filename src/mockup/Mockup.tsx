import { useEffect, useState } from 'react'
import { CharacterSheet } from './CharacterSheet'
import { OrgSheet } from './OrgSheet'
import type { SheetRoute } from './Shell'

/** Mockup-only hash routing: #org shows the organisation sheet. */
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

  const go = (r: SheetRoute) => {
    window.location.hash = r === 'org' ? '#org' : ''
    setRoute(r)
  }

  return route === 'org' ? <OrgSheet onRoute={go} /> : <CharacterSheet onRoute={go} />
}
