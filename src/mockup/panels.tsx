import {
  ArrowUpRight,
  BadgeCheck,
  ImagePlus,
  Plus,
  ScrollText,
  Share2,
  Sparkles,
  TrendingUp,
  Zap,
} from 'lucide-react'
import {
  BADGE_ACCENT,
  BADGE_ICON,
  badgeCount,
  badgeKindBlurb,
  badgeWall,
  comms,
  identity,
  level,
  pinnedQuests,
  profileUrl,
  QUEST_ACCENT,
  QUEST_ICON,
  QUEST_XP,
  questXp,
  quests,
  totalXp,
  xpCeil,
  xpFloor,
  type BadgeKind,
  type Quest,
} from './data'
import {
  ACCENT,
  Chip,
  GhostButton,
  GlyphArt,
  Icon,
  Meter,
  Panel,
  PanelHead,
  Scramble,
  Stat,
} from './ui'
import { Avatar, CommsRail, QrPlate } from './shared'

/* ── 01 · IDENTITY — who, how to reach them, and the code to share ──────── */

export function IdentityBlock() {
  const pct = (totalXp - xpFloor) / (xpCeil - xpFloor)

  return (
    <Panel
      className="lg:col-span-12"
      accent="lavender"
      bodyClass="relative overflow-hidden"
      delay={60}
    >
      <div className="relative grid gap-6 p-5 md:grid-cols-[auto_1fr_auto] md:items-center md:p-6">
        <Avatar
          seed={7231}
          level={level}
          pct={pct}
          overlay={
            <button className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/75 opacity-0 backdrop-blur-sm transition group-hover:opacity-100">
              <ImagePlus className="h-4 w-4 text-aqua-500" />
              <span className="font-display text-[8px] tracking-[0.2em] text-white/80">
                NFT / UPLOAD
              </span>
            </button>
          }
        />

        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Chip accent="aqua">{identity.title}</Chip>
            <Chip accent="lavender">LVL {level}</Chip>
            <Chip>SINCE {identity.joined}</Chip>
          </div>

          <h1 className="glitch font-display text-4xl leading-none font-bold tracking-tight text-white md:text-6xl">
            <Scramble text={identity.name} />
          </h1>

          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-white/65">
            {identity.bio}
          </p>
        </div>

        {/* the shareable code lives here — top right, above the fold */}
        <QrPlate url={profileUrl} />
      </div>

      <CommsRail items={comms} />
    </Panel>
  )
}

/* ── 02 · PROGRESSION — everything below is what filled this bar ─────────── */

export function ProgressionStrip() {
  const pct = Math.round(((totalXp - xpFloor) / (xpCeil - xpFloor)) * 100)
  const toNext = xpCeil - totalXp
  const projects = quests.filter((q) => q.type === 'PROJECT').length
  const content = quests.filter((q) => q.type === 'CONTENT').length

  return (
    <Panel className="lg:col-span-4" accent="aqua" delay={200} bodyClass="flex h-full flex-col">
      <PanelHead
        icon={<TrendingUp className="h-3.5 w-3.5" />}
        title="PROGRESSION"
        meta={`LVL ${level}`}
        accent="aqua"
      />

      <div className="flex flex-1 flex-col gap-4 p-4">
        <div>
          <div className="mb-2 flex items-baseline justify-between">
            <span className="font-display text-4xl leading-none font-bold text-white">
              {totalXp.toLocaleString()}
              <span className="ml-1 font-data text-xs font-normal text-white/40">XP</span>
            </span>
            <span className="font-data text-[11px] text-aqua-500">{pct}%</span>
          </div>

          <Meter pct={pct} />

          <div className="mt-2 flex justify-between font-data text-[10px] text-white/45">
            <span>LVL {level}</span>
            <span>
              {toNext.toLocaleString()} TO LVL {level + 1}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <Stat
            label="PROJECTS"
            value={String(projects)}
            sub={`×${QUEST_XP.PROJECT}`}
            icon={<Icon name="Rocket" className="h-3 w-3" />}
            accent="aqua"
          />
          <Stat
            label="CONTENT"
            value={String(content)}
            sub={`×${QUEST_XP.CONTENT}`}
            icon={<Icon name="PenLine" className="h-3 w-3" />}
            accent="pink"
          />
          <Stat
            label="BADGES"
            value={String(badgeCount)}
            sub={`${badgeWall.length} orgs`}
            icon={<BadgeCheck className="h-3 w-3" />}
            accent="banana"
          />
        </div>

        <p className="mt-auto flex items-start gap-1.5 font-data text-[10px] leading-relaxed text-white/40">
          <Zap className="mt-px h-3 w-3 shrink-0 text-aqua-500" />
          Posting is the only lever. Badges are worn, not scored — an org can't
          inflate your level.
        </p>
      </div>
    </Panel>
  )
}

/* ── 03 · QUEST LOG — six pinned, the rest on the quests page ───────────── */

const STATUS_TONE: Record<Quest['status'], string> = {
  LIVE: 'text-aqua-500',
  SHIPPED: 'text-white/45',
  'IN PROGRESS': 'text-banana-500',
}

export function QuestLog() {
  const overflow = quests.length - pinnedQuests.length

  return (
    <Panel className="lg:col-span-12" accent="pink" delay={260}>
      <PanelHead
        icon={<ScrollText className="h-3.5 w-3.5" />}
        title="QUEST LOG"
        meta={`${pinnedQuests.length} PINNED · ${totalXp.toLocaleString()} XP`}
        accent="pink"
      />

      <div className="grid gap-2 p-3 md:grid-cols-2 xl:grid-cols-3">
        {pinnedQuests.map((q) => (
          <QuestCard key={q.id} quest={q} />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-3">
        <span className="font-data text-[10px] text-white/40">
          ↳ six pinned here · adding and reordering happens on the quests page
        </span>
        <div className="flex items-center gap-2">
          <GhostButton accent="aqua">
            <Plus className="h-3 w-3" /> ADD QUEST
          </GhostButton>
          <a
            href="#"
            className="group flex items-center gap-1.5 font-display text-[10px] tracking-[0.2em] text-white/65 transition hover:text-pink-500"
          >
            ALL {quests.length} QUESTS
            {overflow > 0 && <span className="font-data text-white/30">(+{overflow})</span>}
            <ArrowUpRight className="h-3 w-3 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
          </a>
        </div>
      </div>
    </Panel>
  )
}

export function QuestCard({ quest: q }: { quest: Quest }) {
  const accent = QUEST_ACCENT[q.type]

  return (
    <a
      href="#"
      style={{ '--accent': ACCENT[accent] } as React.CSSProperties}
      className="slab cut-sm group relative flex flex-col gap-2 overflow-hidden p-3 pl-4"
    >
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
          <Icon name={QUEST_ICON[q.type]} className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-display text-sm font-semibold tracking-[0.12em] text-white">
            {q.title}
          </h3>
          <div className="flex items-center gap-2 font-data text-[9px] tracking-widest">
            <span className={STATUS_TONE[q.status]}>[{q.status}]</span>
            <span className="text-white/30">{q.date}</span>
          </div>
        </div>
        <span
          className="shrink-0 font-data text-[11px] font-medium"
          style={{ color: ACCENT[accent] }}
        >
          +{questXp(q)}
        </span>
      </div>

      <p className="text-[12px] leading-snug text-white/55">{q.blurb}</p>

      <div className="mt-auto flex items-end gap-2">
        <div className="flex flex-1 flex-wrap gap-1.5">
          {q.stack.map((s) => (
            <span
              key={s}
              className="font-data text-[9px] text-white/40 before:mr-1 before:text-white/15 before:content-['//']"
            >
              {s}
            </span>
          ))}
        </div>
        <span className="flex shrink-0 items-center gap-1 font-data text-[10px] text-white/30 transition group-hover:text-white/80">
          {q.link.split('/')[0]}
          <ArrowUpRight className="h-3 w-3 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
        </span>
      </div>
    </a>
  )
}

/* ── 04 · BADGE WALL — the part you don't write yourself ────────────────── */

export function BadgeWall() {
  return (
    <Panel className="lg:col-span-12" accent="banana" delay={320} bodyClass="relative">
      <PanelHead
        icon={<BadgeCheck className="h-3.5 w-3.5" />}
        title="BADGES"
        meta={`${badgeCount} FROM ${badgeWall.length} ORGS · ISSUANCE COMING SOON`}
        accent="banana"
      />

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-white/8 px-4 py-2.5">
        <span className="mr-auto font-data text-[10px] text-white/45">
          Organisations issue these. You claim them and choose which to wear.
        </span>
        {(Object.keys(BADGE_ICON) as BadgeKind[]).map((k) => (
          <span
            key={k}
            className="cut-sm flex items-center gap-1.5 border border-white/8 bg-black/30 px-2 py-1"
            title={badgeKindBlurb[k]}
          >
            <Icon
              name={BADGE_ICON[k]}
              className="h-3 w-3"
              style={{ color: ACCENT[BADGE_ACCENT[k]] }}
            />
            <span
              className="font-display text-[9px] tracking-[0.18em]"
              style={{ color: ACCENT[BADGE_ACCENT[k]] }}
            >
              {k}
            </span>
            <span className="hidden font-data text-[9px] text-white/35 2xl:inline">
              {badgeKindBlurb[k]}
            </span>
          </span>
        ))}
      </div>

      <div className="grid gap-3 p-3 lg:grid-cols-2">
        {badgeWall.map((entry) => (
          <IssuerCard key={entry.handle} entry={entry} />
        ))}
      </div>
    </Panel>
  )
}

function IssuerCard({ entry }: { entry: (typeof badgeWall)[number] }) {
  const membership = entry.badges.find((b) => b.kind === 'MEMBERSHIP')
  const rest = entry.badges.filter((b) => b.kind !== 'MEMBERSHIP')

  return (
    <div
      style={{ '--accent': ACCENT[entry.accent] } as React.CSSProperties}
      className="slab cut relative overflow-hidden"
    >
      <span className="tick absolute inset-y-0 left-0 w-[2px]" />

      {/* issuer header */}
      <div className="flex items-center gap-3 border-b border-white/8 p-3 pl-4">
        <div className="hex h-10 w-10 shrink-0 overflow-hidden bg-black">
          <GlyphArt seed={entry.seed} className="h-full w-full" shapes={5} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <a
              href="#"
              className="truncate font-display text-[13px] font-semibold tracking-[0.14em] text-white hover:underline"
            >
              {entry.org}
            </a>
            {membership && <Chip accent={entry.accent}>{membership.label}</Chip>}
          </div>
          <div className="font-data text-[9px] tracking-widest text-white/35">
            giftro.dev/{entry.handle} · SINCE {entry.since}
          </div>
        </div>
        <span className="shrink-0 font-display text-lg font-bold text-white/80">
          {entry.badges.length}
        </span>
      </div>

      {/* what they've handed you */}
      <div className="flex flex-wrap gap-1.5 p-3">
        {rest.map((b) => (
          <span
            key={b.label}
            className="cut-sm flex items-center gap-1.5 border px-2 py-1"
            style={{
              borderColor: `color-mix(in srgb, ${ACCENT[BADGE_ACCENT[b.kind]]} 30%, transparent)`,
              background: `color-mix(in srgb, ${ACCENT[BADGE_ACCENT[b.kind]]} 8%, transparent)`,
            }}
          >
            <Icon
              name={BADGE_ICON[b.kind]}
              className="h-3 w-3"
              style={{ color: ACCENT[BADGE_ACCENT[b.kind]] }}
            />
            <span className="font-display text-[10px] tracking-[0.12em] text-white/85">
              {b.label}
            </span>
            <span className="font-data text-[9px] text-white/30">{b.date}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

/* ── 05 · FOOTER STRIP ──────────────────────────────────────────────────── */

export function ShareStrip() {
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
        <div className="flex gap-2">
          <GhostButton className="px-4 py-2 text-[11px]" accent="sky">
            <Share2 className="h-3.5 w-3.5" /> SHARE SHEET
          </GhostButton>
          <button className="cut-sm flex items-center gap-2 bg-gradient-to-r from-aqua-500 via-sky-500 to-lavender-500 px-4 py-2 font-display text-[11px] font-semibold tracking-[0.2em] text-black transition hover:brightness-110">
            <Sparkles className="h-3.5 w-3.5" /> MINT CHARACTER
          </button>
        </div>
      </div>
    </Panel>
  )
}
