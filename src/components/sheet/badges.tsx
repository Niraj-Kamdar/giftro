// The badge wall: the part of a sheet its owner did not write.
//
// Every badge here was issued by an org and is rendered from D1, so this
// component takes data as props like the rest of the sheet. Aura is computed
// from the kinds on display (`badgeAura`), never read from a column.

import { BadgeCheck, Icon } from '../icons'
import type { BadgeOnSheet } from '../../lib/db/badge'
import { badgeAura, badgeAuraTotal, type BadgeKind } from '../../lib/validation/badge'
import { ACCENT, Panel, PanelHead, type AccentName } from './ui'

const KIND_STYLE: Record<BadgeKind, { icon: string; accent: AccentName; blurb: string }> = {
  MEMBERSHIP: { icon: 'IdCard', accent: 'sky', blurb: 'an org vouches you are one of theirs' },
  ATTENDANCE: { icon: 'MapPin', accent: 'aqua', blurb: 'proof you were actually there' },
  AWARD: { icon: 'Trophy', accent: 'banana', blurb: 'issued for something you won' },
}

const KINDS: readonly BadgeKind[] = ['MEMBERSHIP', 'ATTENDANCE', 'AWARD']

export function BadgeWall({ badges = [] }: { badges?: readonly BadgeOnSheet[] }) {
  const aura = badgeAuraTotal(badges)

  return (
    <Panel className="lg:col-span-12" accent="banana" delay={320} bodyClass="relative">
      <PanelHead
        icon={<BadgeCheck className="h-3.5 w-3.5" />}
        title="BADGES"
        meta={
          badges.length > 0
            ? `${badges.length} · ${aura.toLocaleString()} AURA`
            : 'NONE ISSUED YET'
        }
        accent="banana"
      />

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-white/8 px-4 py-2.5">
        <span className="me-auto font-data text-[10px] text-white/55">
          Organisations issue these. You claim them and choose which to wear.
        </span>
        {KINDS.map((kind) => {
          const style = KIND_STYLE[kind]
          return (
            <span
              key={kind}
              className="cut-sm flex items-center gap-1.5 border border-white/8 bg-black/30 px-2 py-1"
              title={style.blurb}
            >
              <Icon name={style.icon} className="h-3 w-3" style={{ color: ACCENT[style.accent] }} />
              <span
                className="font-display text-[9px] tracking-[0.18em]"
                style={{ color: ACCENT[style.accent] }}
              >
                {kind}
              </span>
              <span className="font-data text-[9px] text-white/55">+{badgeAura(kind)}</span>
            </span>
          )
        })}
      </div>

      {badges.length > 0 ? (
        <div className="grid gap-2 p-3 md:grid-cols-2 xl:grid-cols-3">
          {badges.map((badge) => (
            <BadgeCard key={badge.id} badge={badge} />
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
          <BadgeCheck className="h-5 w-5 text-white/55" />
          <p className="font-data text-[11px] text-white/55">
            Nothing issued yet. Badges come from organisations, not from posting
            — and each one carries Aura of its own.
          </p>
        </div>
      )}
    </Panel>
  )
}

function BadgeCard({ badge }: { badge: BadgeOnSheet }) {
  const style = KIND_STYLE[badge.kind]

  return (
    <a
      href={`/badge/${badge.id}`}
      style={{ '--accent': ACCENT[style.accent] } as React.CSSProperties}
      className="slab cut-sm group relative flex items-center gap-2.5 overflow-hidden p-3 ps-4"
    >
      <span className="tick absolute inset-y-0 start-0 w-[2px]" />

      <span
        className="cut-sm flex h-9 w-9 shrink-0 items-center justify-center border"
        style={{
          color: ACCENT[style.accent],
          borderColor: `color-mix(in srgb, ${ACCENT[style.accent]} 35%, transparent)`,
          background: `color-mix(in srgb, ${ACCENT[style.accent]} 10%, transparent)`,
        }}
      >
        <Icon name={style.icon} className="h-4 w-4" />
      </span>

      <div className="min-w-0 flex-1">
        <h3 className="truncate font-display text-sm font-semibold tracking-[0.1em] text-white">
          {badge.name}
        </h3>
        <div className="flex items-center gap-1.5 font-data text-[9px] tracking-widest text-white/55">
          <span>{badge.kind}</span>
          <span aria-hidden>·</span>
          <span className="truncate">@{badge.issuerHandle}</span>
          {badge.issuerVerified && (
            <BadgeCheck
              className="h-3 w-3 shrink-0 text-aqua-500"
              aria-label="verified issuer"
            />
          )}
        </div>
      </div>

      <span
        className="shrink-0 font-data text-[11px] font-medium"
        style={{ color: ACCENT[style.accent] }}
      >
        +{badgeAura(badge.kind)}
      </span>
    </a>
  )
}
