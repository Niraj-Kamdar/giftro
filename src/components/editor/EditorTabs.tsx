// The editor's section switcher.
//
// Its own component rather than a block inside Editor: it is the one piece of
// the editor that is pure navigation, so it can be rendered (and tested)
// without the wallet stack, the form drafts or the API. The tab order itself
// lives in tabs.ts.

import { TABS, type Tab } from './tabs'

export function EditorTabs({
  tab,
  questCount,
  highlightTab = null,
  onSelect,
}: {
  tab: Tab
  questCount: number
  /** The tab a running tour step points at; ringed so it can be found. */
  highlightTab?: string | null
  onSelect: (tab: Tab) => void
}) {
  return (
    <nav aria-label="Editor sections" className="mb-7 flex flex-wrap gap-1.5">
      {TABS.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          onClick={() => onSelect(id)}
          aria-current={tab === id ? 'page' : undefined}
          className={`cut-sm flex items-center gap-1.5 border px-3 py-1.5 font-display text-[10px] tracking-[0.18em] transition ${
            tab === id
              ? 'border-aqua-500/45 bg-aqua-500/12 text-aqua-500'
              : 'border-white/10 bg-black/30 text-white/55 hover:text-white/75'
          } ${
            highlightTab === id ? 'ring-2 ring-aqua-500 ring-offset-2 ring-offset-[#04040a]' : ''
          }`}
        >
          <Icon className="h-3 w-3" />
          {label}
          {id === 'quests' && <span className="font-data text-white/55">{questCount}</span>}
        </button>
      ))}
    </nav>
  )
}
