// The editor's tab order, in its own module so EditorTabs.tsx exports only a
// component: React fast refresh gives up on a file that mixes the two.
//
// `Tab` and `TABS` live here because the order is shared property: the 1-6
// shortcuts read it, the completeness strip names tabs from it, and the nav
// renders it.

import { ImagePlus, ScrollText, Sparkles, TrendingUp, User } from '../icons'

export type Tab = 'identity' | 'banner' | 'appearance' | 'quests' | 'sections' | 'analytics'

export const TABS: readonly { id: Tab; label: string; icon: typeof User }[] = [
  { id: 'identity', label: 'IDENTITY', icon: User },
  { id: 'banner', label: 'BANNER', icon: Sparkles },
  { id: 'appearance', label: 'APPEARANCE', icon: ImagePlus },
  { id: 'quests', label: 'QUESTS', icon: ScrollText },
  { id: 'sections', label: 'SECTIONS', icon: ScrollText },
  { id: 'analytics', label: 'ANALYTICS', icon: TrendingUp },
]
