// What you actually get, on the landing page.
//
// The hero used to be the banner alone, which undersold it — a typing GIF
// explains the product Giftro started as, not the one it is. This is the sheet
// in miniature: who you are, the links, the banner, the XP and the work, in one
// glance and in the same visual language as the real thing.
//
// It is built from the sheet's own primitives rather than screenshotted, so it
// cannot go stale, and from an invented person rather than a real one, so the
// landing page neither depends on someone's row still existing nor puts words
// in the mouth of anybody who did not agree to be the demo.

import { commMark } from '../../lib/comms'
import { BadgeCheck, Icon, MarkIcon, Sparkles } from '../icons'
import { Avatar } from '../sheet/shared'
import { ACCENT, Chip, Meter, Panel, type AccentName } from '../sheet/ui'
import { BannerDemo } from './BannerDemo'

const COMMS = [
  { label: 'X', handle: 'mirabuilds' },
  { label: 'GITHUB', handle: 'mira-ok' },
  { label: 'TELEGRAM', handle: 'mirabuilds' },
  { label: 'SITE', handle: 'mira.dev' },
]

const QUESTS: readonly {
  title: string
  kind: string
  icon: string
  xp: string
  accent: AccentName
}[] = [
  { title: 'DEVNET FAUCET, BUT FAST', kind: 'PROJECT · SHIPPED', icon: 'Rocket', xp: '+500', accent: 'aqua' },
  { title: 'WHY RENT EXISTS ON SOLANA', kind: 'CONTENT · SHIPPED', icon: 'PenLine', xp: '+300', accent: 'pink' },
]

const BADGES: readonly { kind: string; accent: AccentName }[] = [
  { kind: 'MEMBERSHIP', accent: 'sky' },
  { kind: 'ATTENDANCE', accent: 'aqua' },
  { kind: 'AWARD', accent: 'banana' },
]

export function SheetPeek() {
  return (
    <Panel accent="lavender" bodyClass="overflow-hidden">
      {/* chrome — the URL is the product, so it opens the picture */}
      <div className="flex items-center gap-2 border-b border-white/8 px-3 py-2">
        <span className="blip h-1.5 w-1.5 rounded-full bg-aqua-500 text-aqua-500" />
        <span className="font-data text-[10px] text-white/45">giftro.dev/</span>
        <span className="font-data text-[10px] text-white">mira</span>
        <span className="flex-1" />
        <span className="font-display text-[9px] tracking-[0.2em] text-lavender-500">LVL 3</span>
      </div>

      <div className="flex items-center gap-3 px-3 pt-3">
        {/* The level is on the chrome row already, so the plate comes off. */}
        <Avatar seed={4211} level={3} pct={0.3} size="h-16 w-16" label={null} />
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
            <Chip accent="aqua" className="!text-[9px]">
              SOLANA DEV
            </Chip>
            <Chip className="!text-[9px]">SINCE MAR 2021</Chip>
          </div>
          <div className="font-display text-xl leading-none font-bold tracking-tight text-white">
            MIRA OKONKWO
          </div>
          <p className="mt-1.5 text-[11px] leading-snug text-white/55">
            Rust, RPC plumbing, and far too many devnet wallets.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 px-3 py-3">
        {COMMS.map((comm, index) => (
          <span
            key={comm.label}
            className="slab cut-sm flex items-center gap-1.5 px-2 py-1 text-white/70"
            style={
              {
                '--accent': ACCENT[(['sky', 'lavender', 'aqua', 'banana'] as const)[index]],
              } as React.CSSProperties
            }
          >
            <MarkIcon mark={commMark(comm)} className="h-3 w-3 opacity-70" />
            <span className="font-data text-[10px]">{comm.handle}</span>
          </span>
        ))}
      </div>

      <div className="px-3">
        <div className="mb-1.5 flex items-center gap-2">
          <Sparkles className="h-3 w-3 text-lavender-500" />
          <span className="font-display text-[9px] tracking-[0.24em] text-white/50">
            BANNER · GIF
          </span>
          <span className="h-px flex-1 bg-gradient-to-r from-white/12 to-transparent" />
          <span className="font-data text-[9px] text-white/30">for your README</span>
        </div>
        <BannerDemo />
      </div>

      <div className="px-3 pt-3">
        <div className="mb-1.5 flex items-baseline justify-between">
          <span className="font-display text-lg leading-none font-bold text-white">
            2,300
            <span className="ml-1 font-data text-[10px] font-normal text-white/40">XP</span>
          </span>
          <span className="font-data text-[10px] text-aqua-500">30%</span>
        </div>
        <Meter pct={30} segments={28} />
      </div>

      <div className="grid gap-1.5 px-3 pt-3 sm:grid-cols-2">
        {QUESTS.map((quest) => (
          <div
            key={quest.title}
            className="slab cut-sm relative overflow-hidden p-2.5 pl-3"
            style={{ '--accent': ACCENT[quest.accent] } as React.CSSProperties}
          >
            <span className="tick absolute inset-y-0 left-0 w-[2px]" />
            <div className="flex items-center gap-2">
              <Icon
                name={quest.icon}
                className="h-3 w-3 shrink-0"
                style={{ color: ACCENT[quest.accent] }}
              />
              <span className="truncate font-display text-[11px] font-semibold tracking-[0.1em] text-white">
                {quest.title}
              </span>
              <span
                className="ml-auto font-data text-[10px]"
                style={{ color: ACCENT[quest.accent] }}
              >
                {quest.xp}
              </span>
            </div>
            <div className="mt-1 font-data text-[9px] tracking-widest text-white/30">
              {quest.kind}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-white/8 px-3 py-2.5">
        <BadgeCheck className="h-3 w-3 text-banana-500" />
        <span className="mr-auto font-display text-[9px] tracking-[0.2em] text-white/50">
          BADGES
        </span>
        {BADGES.map((badge) => (
          <span
            key={badge.kind}
            className="cut-sm border border-white/8 bg-black/30 px-1.5 py-0.5 font-display text-[8px] tracking-[0.16em]"
            style={{ color: ACCENT[badge.accent] }}
          >
            {badge.kind}
          </span>
        ))}
        <span className="font-data text-[9px] text-white/30">issued, not typed</span>
      </div>
    </Panel>
  )
}
