// The sheet's panels. Every one of these takes its data as props — the mockup
// versions read a placeholder module directly, which is exactly what stopped
// them being usable against a real profile.

import {
  ArrowUpRight,
  BadgeCheck,
  Plus,
  ScrollText,
  Share2,
  Sparkles,
  TrendingUp,
  Zap,
  Icon,
} from '../icons'
import type { Profile } from '../../lib/db/profile'
import type { Quest } from '../../lib/db/quest'
import type { QuestStatus, QuestType } from '../../lib/validation/quest'
import {
  avatarSeed,
  formatMonth,
  linkLabel,
  questDateLabel,
  questHref,
  questXp,
  statusLabel,
  type Progression,
} from '../../lib/sheet/view'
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
import { Avatar, CommsRail, QrPlate } from './shared'
import { CardDownloadButton } from './CardExport'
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
  SHIPPED: 'text-white/45',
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
        <Avatar seed={avatarSeed(profile)} level={progression.level} pct={progression.fraction} />

        <div className="col-span-2 min-w-0 md:col-span-1 md:col-start-2 md:row-start-1">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {profile.title && <Chip accent="aqua">{profile.title}</Chip>}
            <Chip accent="lavender">LVL {progression.level}</Chip>
            {joined && <Chip>SINCE {joined}</Chip>}
          </div>

          <h1 className="glitch font-display text-4xl leading-none font-bold tracking-tight text-white md:text-6xl">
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

export function ProgressionStrip({ progression }: { progression: Progression }) {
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
              <span className="ml-1 font-data text-xs font-normal text-white/40">XP</span>
            </span>
            <span className="font-data text-[11px] text-aqua-500">{progression.percent}%</span>
          </div>

          <Meter pct={progression.percent} />

          <div className="mt-2 flex justify-between font-data text-[10px] text-white/45">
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
            value="0"
            sub="soon"
            icon={<BadgeCheck className="h-3 w-3" />}
            accent="banana"
          />
        </div>

        <p className="mt-auto flex items-start gap-1.5 font-data text-[10px] leading-relaxed text-white/40">
          <Zap className="mt-px h-3 w-3 shrink-0 text-aqua-500" />
          XP comes from what you post and what an org issues you. Pinning is
          curation — hiding a quest doesn't deflate your level.
        </p>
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
        meta={`${pinned.length} PINNED · ${totalXp.toLocaleString()} XP`}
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
          <ScrollText className="h-5 w-5 text-white/20" />
          <p className="font-data text-[11px] text-white/45">
            No quests posted yet. Everything on this sheet is self-posted — this is
            where the work goes.
          </p>
        </div>
      )}

      {(editHref || overflow > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-3">
          <span className="font-data text-[10px] text-white/40">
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
              <span className="font-display text-[10px] tracking-[0.2em] text-white/45">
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
            {date && <span className="text-white/30">{date}</span>}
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
              className="font-data text-[9px] text-white/40 before:mr-1 before:text-white/15 before:content-['//']"
            >
              {item}
            </span>
          ))}
        </div>
        {href && (
          <span className="flex shrink-0 items-center gap-1 font-data text-[10px] text-white/30 transition group-hover:text-white/80">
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

/* ── 04 · BADGE WALL — the part you don't write yourself ────────────────── */

const BADGE_KINDS = [
  { kind: 'MEMBERSHIP', icon: 'IdCard', accent: 'sky', blurb: 'an org vouches you are one of theirs' },
  { kind: 'ATTENDANCE', icon: 'MapPin', accent: 'aqua', blurb: 'proof you were actually there' },
  { kind: 'AWARD', icon: 'Trophy', accent: 'banana', blurb: 'issued for something you won' },
] as const

/**
 * Issuance is not built — it is heading on-chain as batch-minted soulbound
 * tokens, so this panel has nothing to read yet. It renders the empty state
 * rather than being hidden, because "what this becomes" is the point of it.
 */
export function BadgeWall() {
  return (
    <Panel className="lg:col-span-12" accent="banana" delay={320} bodyClass="relative">
      <PanelHead
        icon={<BadgeCheck className="h-3.5 w-3.5" />}
        title="BADGES"
        meta="ISSUANCE COMING SOON"
        accent="banana"
      />

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-white/8 px-4 py-2.5">
        <span className="mr-auto font-data text-[10px] text-white/45">
          Organisations issue these. You claim them and choose which to wear.
        </span>
        {BADGE_KINDS.map((badge) => (
          <span
            key={badge.kind}
            className="cut-sm flex items-center gap-1.5 border border-white/8 bg-black/30 px-2 py-1"
            title={badge.blurb}
          >
            <Icon name={badge.icon} className="h-3 w-3" style={{ color: ACCENT[badge.accent] }} />
            <span
              className="font-display text-[9px] tracking-[0.18em]"
              style={{ color: ACCENT[badge.accent] }}
            >
              {badge.kind}
            </span>
            <span className="hidden font-data text-[9px] text-white/35 2xl:inline">
              {badge.blurb}
            </span>
          </span>
        ))}
      </div>

      <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
        <BadgeCheck className="h-5 w-5 text-white/20" />
        <p className="font-data text-[11px] text-white/45">
          Nothing issued yet. Badges come from organisations, not from posting —
          and each one carries XP of its own.
        </p>
      </div>
    </Panel>
  )
}

/* ── 05 · FOOTER STRIP ──────────────────────────────────────────────────── */

export function ShareStrip({ url, card }: { url: string; card: CardData }) {
  return (
    <Panel className="lg:col-span-12" accent="sky" delay={380}>
      <div className="flex flex-col items-center justify-between gap-4 p-4 md:flex-row">
        <div className="flex items-center gap-3">
          <span className="blip mt-0.5 h-2 w-2 rounded-full bg-aqua-500 text-aqua-500" />
          <div>
            <div className="font-display text-[11px] tracking-[0.24em] text-white/80">
              SHEET IS PUBLIC
            </div>
            <div className="font-data text-[10px] text-white/45">
              free forever · everything on it is yours to edit · minting is optional
            </div>
          </div>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <ShareButton url={url} />
          {/* The printable half of sharing: same link, on card stock. */}
          <CardDownloadButton card={card} className="px-4 py-2 text-[11px]" />
          <button
            disabled
            title="Minting is not built yet"
            className="cut-sm flex cursor-not-allowed items-center gap-2 bg-gradient-to-r from-aqua-500 via-sky-500 to-lavender-500 px-4 py-2 font-display text-[11px] font-semibold tracking-[0.2em] text-black opacity-40"
          >
            <Sparkles className="h-3.5 w-3.5" /> MINT CHARACTER
          </button>
        </div>
      </div>
    </Panel>
  )
}

function ShareButton({ url }: { url: string }) {
  return (
    <GhostButton
      className="px-4 py-2 text-[11px]"
      accent="sky"
      onClick={() => void navigator.clipboard?.writeText(`https://${url}`)}
    >
      <Share2 className="h-3.5 w-3.5" /> SHARE SHEET
    </GhostButton>
  )
}
