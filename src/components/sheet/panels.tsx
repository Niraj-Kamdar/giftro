// The sheet's panels. Every one of these takes its data as props — the mockup
// versions read a placeholder module directly, which is exactly what stopped
// them being usable against a real profile.

import {
  ArrowUpRight,
  BadgeCheck,
  Plus,
  ScrollText,
  Sparkles,
  TrendingUp,
  Zap,
  Icon,
} from '../icons'
import type { Profile } from '../../lib/db/profile'
import type { Quest } from '../../lib/db/quest'
import type { QuestStatus, QuestType } from '../../lib/validation/quest'
import { auraBreakdown } from '../../lib/aura/score'
import { MintButton } from '../mint/MintLauncher'
import {
  auraHistory,
  avatarSeed,
  formatMonth,
  linkLabel,
  questDateLabel,
  questHref,
  questXp,
  statusLabel,
  type AuraLedgerMovement,
  type Progression,
} from '../../lib/sheet/view'
import { resolveAppearance } from '../../lib/sheet/appearance'
import {
  ACCENT,
  Chip,
  GhostButton,
  Meter,
  Panel,
  PanelHead,
  Scramble,
  Stat,
  type AccentName,
} from './ui'
import { Avatar } from './avatar'
import { AuraHistoryChart } from './auraHistory'
import { CommsRail, QrPlate } from './shared'
import { CardDownloadButton } from './CardExport'
import { ShareMenu } from '../share/ShareMenu'
import type { CardData } from '../../lib/card/render'

const QUEST_ICON: Record<QuestType, string> = {
  PROJECT: 'Rocket',
  CONTENT: 'PenLine',
}

const QUEST_ACCENT: Record<QuestType, AccentName> = {
  PROJECT: 'aqua',
  CONTENT: 'pink',
}

const STATUS_TONE: Record<QuestStatus, string> = {
  IN_PROGRESS: 'text-banana-500',
  SHIPPED: 'text-white/55',
}

/* ── 01 · IDENTITY — who, how to reach them, and the code to share ──────── */

export function IdentityBlock({
  profile,
  progression,
  url,
}: {
  profile: Profile
  progression: Progression
  url: string
}) {
  const joined = formatMonth(profile.joinedOn)
  // The portrait is the one appearance field a panel owns: theme and layout
  // are the Shell's, but an avatar sits inside the identity block.
  const appearance = resolveAppearance(profile.appearance)

  return (
    <Panel
      className="lg:col-span-12"
      accent="lavender"
      bodyClass="relative overflow-hidden"
      delay={60}
    >
      {/*
        Three cells, placed rather than flowed, because the phone order is not
        the desktop order: on a phone the avatar and the scan plate share the
        first row and the name runs full width underneath, and from md the three
        sit side by side. Explicit placement is what lets the name stay ahead of
        the plate in the DOM in both.
      */}
      <div className="relative grid grid-cols-[auto_1fr] items-start gap-x-4 gap-y-5 p-5 md:grid-cols-[auto_1fr_auto] md:items-center md:gap-6 md:p-6">
        <Avatar
          seed={avatarSeed(profile)}
          level={progression.level}
          pct={progression.fraction}
          src={appearance.avatarUrl}
        />

        <div className="col-span-2 min-w-0 md:col-span-1 md:col-start-2 md:row-start-1">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {profile.title && <Chip accent="aqua">{profile.title}</Chip>}
            <Chip accent="lavender">LVL {progression.level}</Chip>
            {joined && <Chip>SINCE {joined}</Chip>}
          </div>

          <h1 className="glitch font-display text-4xl leading-none font-bold tracking-tight break-words text-white md:text-6xl">
            <Scramble text={profile.displayName} />
          </h1>

          {profile.bio && (
            <p className="mt-4 max-w-md text-[15px] leading-relaxed text-white/65">{profile.bio}</p>
          )}
        </div>

        {/* the shareable code lives here — top right, above the fold */}
        <QrPlate
          url={url}
          className="col-start-2 row-start-1 justify-self-end md:col-start-3 md:row-start-1"
        />
      </div>

      <CommsRail items={profile.comms} />
    </Panel>
  )
}

/* ── 02 · PROGRESSION — everything below is what filled this bar ─────────── */

export function ProgressionStrip({
  progression,
  badgeCount = 0,
  badgeAura = 0,
}: {
  progression: Progression
  badgeCount?: number
  badgeAura?: number
}) {
  return (
    <Panel className="lg:col-span-4" accent="aqua" delay={200} bodyClass="flex h-full flex-col">
      <PanelHead
        icon={<TrendingUp className="h-3.5 w-3.5" />}
        title="PROGRESSION"
        meta={`LVL ${progression.level}`}
        accent="aqua"
      />

      <div className="flex flex-1 flex-col gap-4 p-4">
        <div>
          <div className="mb-2 flex items-baseline justify-between">
            <span className="font-display text-4xl leading-none font-bold text-white">
              {progression.totalXp.toLocaleString()}
              <span className="ml-1 font-data text-xs font-normal text-white/55">AURA</span>
            </span>
            <span className="font-data text-[11px] text-aqua-500">{progression.percent}%</span>
          </div>

          <Meter pct={progression.percent} />

          <div className="mt-2 flex justify-between font-data text-[10px] text-white/55">
            <span>LVL {progression.level}</span>
            <span>
              {progression.toNext.toLocaleString()} TO LVL {progression.level + 1}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <Stat
            label="PROJECTS"
            value={String(progression.projects)}
            sub="×500"
            icon={<Icon name="Rocket" className="h-3 w-3" />}
            accent="aqua"
          />
          <Stat
            label="CONTENT"
            value={String(progression.content)}
            sub="×300"
            icon={<Icon name="PenLine" className="h-3 w-3" />}
            accent="pink"
          />
          <Stat
            label="BADGES"
            value={String(badgeCount)}
            sub={badgeAura > 0 ? `+${badgeAura}` : 'none yet'}
            icon={<BadgeCheck className="h-3 w-3" />}
            accent="banana"
          />
        </div>

        <p className="mt-auto flex items-start gap-1.5 font-data text-[10px] leading-relaxed text-white/55">
          <Zap className="mt-px h-3 w-3 shrink-0 text-aqua-500" />
          Aura comes from what you post and what an org issues you. Pinning is
          curation — hiding a quest doesn't deflate your level.
        </p>
      </div>
    </Panel>
  )
}

/* ── 02b · AURA BREAKDOWN — every source, plus the history that moved it ─── */

/** `+500`, `-120`, `0` — a source can be negative once vouching moves it. */
const signedAura = (value: number): string =>
  `${value > 0 ? '+' : ''}${value.toLocaleString()}`

/**
 * The sum the level meter uses, itemised.
 *
 * `vouchAura` is optional on purpose: the OG card, the embed and the mint
 * metadata render the quest-only sheet and know nothing about the ledger, so
 * omitting it keeps the VOUCHES row marked NOT LIVE exactly as before. The
 * full sheet always passes it (a number, zero included), which turns the row
 * live and adds the ledger's movements to the total.
 *
 * `history` is the profile's `aura_ledger` rows, newest first as the database
 * returns them; `auraHistory` puts them in order and the chart renders nothing
 * when there are none, leaving the breakdown as the empty state.
 */
export function AuraPanel({
  baseAura = 0,
  questAura = 0,
  badgeAura = 0,
  vouchAura,
  history = [],
}: {
  baseAura?: number
  questAura?: number
  badgeAura?: number
  /** The vouch ledger's sum. Omitted by callers that do not load the ledger. */
  vouchAura?: number
  history?: readonly AuraLedgerMovement[]
}) {
  const breakdown = auraBreakdown({ baseAura, questAura, badgeAura })
  const vouches = vouchAura === undefined ? null : vouchAura
  // Same zero wall as deriveProgression: a downvote deficit cannot produce a
  // negative total on the sheet.
  const total = Math.max(0, breakdown.total + (vouches ?? 0))
  const series = auraHistory(history)

  const sources = breakdown.sources.map((source) =>
    source.key === 'VOUCHES' && vouches !== null
      ? { ...source, value: vouches, live: true, note: 'vouch cycles · vesting' }
      : source,
  )

  return (
    <Panel className="lg:col-span-8" accent="lavender" delay={230} bodyClass="flex h-full flex-col">
      <PanelHead
        icon={<Sparkles className="h-3.5 w-3.5" />}
        title="AURA BREAKDOWN"
        meta={`${total.toLocaleString()} TOTAL`}
        accent="lavender"
      />

      <div className="flex flex-1 flex-col gap-2 p-4">
        <AuraHistoryChart points={series.points} total={total} />

        {sources.map((source) => (
          <div
            key={source.key}
            className="flex items-center justify-between gap-3 border-b border-white/8 pb-2 last:border-0 last:pb-0"
          >
            <div className="min-w-0">
              <div className="font-display text-[10px] tracking-[0.2em] text-white/80">
                {source.label}
              </div>
              <div className="font-data text-[10px] text-white/55">{source.note}</div>
            </div>
            {source.live ? (
              <span className="shrink-0 font-data text-sm text-lavender-500">
                {signedAura(source.value ?? 0)}
              </span>
            ) : (
              <span className="cut-sm shrink-0 border border-white/12 bg-black/30 px-2 py-1 font-display text-[9px] tracking-[0.18em] text-white/55">
                NOT LIVE
              </span>
            )}
          </div>
        ))}

        <a
          href="/methodology"
          className="mt-auto flex items-center gap-1.5 pt-2 font-data text-[10px] text-white/55 transition hover:text-white/80"
        >
          HOW EVERY NUMBER IS COUNTED
          <ArrowUpRight className="h-3 w-3" />
        </a>
      </div>
    </Panel>
  )
}

/* ── 03 · QUEST LOG — the pinned few, with the rest counted ─────────────── */

export function QuestLog({
  pinned,
  total,
  totalXp,
  editHref,
}: {
  pinned: readonly Quest[]
  total: number
  totalXp: number
  editHref?: string
}) {
  const overflow = total - pinned.length

  return (
    <Panel className="lg:col-span-12" accent="pink" delay={260}>
      <PanelHead
        icon={<ScrollText className="h-3.5 w-3.5" />}
        title="QUEST LOG"
        meta={`${pinned.length} PINNED · ${totalXp.toLocaleString()} AURA`}
        accent="pink"
      />

      {pinned.length > 0 ? (
        <div className="grid gap-2 p-3 md:grid-cols-2 xl:grid-cols-3">
          {pinned.map((quest) => (
            <QuestCard key={quest.id} quest={quest} />
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
          <ScrollText className="h-5 w-5 text-white/55" />
          <p className="font-data text-[11px] text-white/55">
            No quests posted yet. Everything on this sheet is self-posted — this is
            where the work goes.
          </p>
        </div>
      )}

      {(editHref || overflow > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-3">
          <span className="font-data text-[10px] text-white/55">
            ↳ pinned quests show here · everything else stays in the log
          </span>
          <div className="flex items-center gap-2">
            {editHref && (
              <a href={editHref}>
                <GhostButton accent="aqua">
                  <Plus className="h-3 w-3" /> ADD QUEST
                </GhostButton>
              </a>
            )}
            {overflow > 0 && (
              <span className="font-display text-[10px] tracking-[0.2em] text-white/55">
                +{overflow} MORE
              </span>
            )}
          </div>
        </div>
      )}
    </Panel>
  )
}

export function QuestCard({ quest }: { quest: Quest }) {
  const accent = QUEST_ACCENT[quest.type]
  const href = questHref(quest.link)
  const date = questDateLabel(quest)

  const inner = (
    <>
      <span className="tick absolute inset-y-0 left-0 w-[2px]" />

      <div className="flex items-center gap-2">
        <span
          className="cut-sm flex h-7 w-7 shrink-0 items-center justify-center border"
          style={{
            color: ACCENT[accent],
            borderColor: `color-mix(in srgb, ${ACCENT[accent]} 35%, transparent)`,
            background: `color-mix(in srgb, ${ACCENT[accent]} 10%, transparent)`,
          }}
        >
          <Icon name={QUEST_ICON[quest.type]} className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-display text-sm font-semibold tracking-[0.12em] text-white">
            {quest.title}
          </h3>
          <div className="flex items-center gap-2 font-data text-[9px] tracking-widest">
            <span className={STATUS_TONE[quest.status]}>[{statusLabel(quest.status)}]</span>
            {date && <span className="text-white/55">{date}</span>}
          </div>
        </div>
        <span
          className="shrink-0 font-data text-[11px] font-medium"
          style={{ color: ACCENT[accent] }}
        >
          +{questXp(quest)}
        </span>
      </div>

      {quest.blurb && <p className="text-[12px] leading-snug text-white/55">{quest.blurb}</p>}

      <div className="mt-auto flex items-end gap-2">
        <div className="flex flex-1 flex-wrap gap-1.5">
          {quest.stack.map((item) => (
            <span
              key={item}
              className="font-data text-[9px] text-white/55 before:mr-1 before:text-white/30 before:content-['//']"
            >
              {item}
            </span>
          ))}
        </div>
        {href && (
          <span className="flex shrink-0 items-center gap-1 font-data text-[10px] text-white/55 transition group-hover:text-white/80">
            {linkLabel(quest.link)}
            <ArrowUpRight className="h-3 w-3 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
          </span>
        )}
      </div>
    </>
  )

  const style = { '--accent': ACCENT[accent] } as React.CSSProperties
  const className = 'slab cut-sm group relative flex flex-col gap-2 overflow-hidden p-3 pl-4'

  // A quest without a link is not a link — an <a href="#"> that scrolls to the
  // top when clicked is worse than plain text.
  return href ? (
    <a href={href} target="_blank" rel="noreferrer noopener" style={style} className={className}>
      {inner}
    </a>
  ) : (
    <div style={style} className={className}>
      {inner}
    </div>
  )
}

/* ── 04 · FOOTER STRIP ──────────────────────────────────────────────────── */

// The badge wall moved to `badges.tsx` when it grew real data. Re-exported so
// the embed sheet keeps its import path without knowing about the move.
export { BadgeWall } from './badges'

export function ShareStrip({
  url,
  card,
  profile,
  isOwner,
  onMinted,
}: {
  url: string
  card: CardData
  profile: Profile
  isOwner: boolean
  onMinted: (profile: Profile) => void
}) {
  return (
    <Panel className="lg:col-span-12" accent="sky" delay={380}>
      <div className="flex flex-col items-center justify-between gap-4 p-4 md:flex-row">
        <div className="flex items-center gap-3">
          <span className="blip mt-0.5 h-2 w-2 rounded-full bg-aqua-500 text-aqua-500" />
          <div>
            <div className="font-display text-[11px] tracking-[0.24em] text-white/80">
              SHEET IS PUBLIC
            </div>
            <div className="font-data text-[10px] text-white/55">
              free forever · everything on it is yours to edit ·{' '}
              {profile.mint ? 'minted as a soulbound token' : 'minting is optional'}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <ShareMenu url={url} title={`${profile.displayName} on Giftro`} />
          {/* The printable half of sharing: same link, on card stock. */}
          <CardDownloadButton card={card} className="px-4 py-2 text-[11px]" />
          <MintButton profile={profile} isOwner={isOwner} onMinted={onMinted} />
        </div>
      </div>
    </Panel>
  )
}
