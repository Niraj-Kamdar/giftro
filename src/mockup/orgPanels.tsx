import {
  ArrowUpRight,
  BadgeCheck,
  CalendarDays,
  ImagePlus,
  Plus,
  ScrollText,
  Share2,
  Sigma,
  Sparkles,
  Stamp,
  Users,
  Icon,
} from '../components/icons'
import {
  awardsIssued,
  events,
  MEMBER_ACCENT,
  memberCount,
  members,
  org,
  orgComms,
  orgLevel,
  orgQuests,
  orgTotalXp,
  orgUrl,
  orgXpBreakdown,
  orgXpCeil,
  orgXpFloor,
  participations,
  type Member,
  type OrgEvent,
} from './orgData'
import {
  ACCENT,
  Chip,
  GhostButton,
  Meter,
  Panel,
  PanelHead,
  Scramble,
} from '../components/sheet/ui'
import { Avatar } from '../components/sheet/avatar'
import { GlyphArt } from '../components/sheet/glyph'
import { CommsRail, QrPlate } from '../components/sheet/shared'
import { QuestCard } from '../components/sheet/panels'

/* ── 01 · IDENTITY ──────────────────────────────────────────────────────── */

export function OrgIdentityBlock() {
  const pct = (orgTotalXp - orgXpFloor) / (orgXpCeil - orgXpFloor)

  return (
    <Panel
      className="lg:col-span-12"
      accent="aqua"
      bodyClass="relative overflow-hidden"
      delay={60}
    >
      <div className="relative grid gap-6 p-5 md:grid-cols-[auto_1fr_auto] md:items-center md:p-6">
        <Avatar
          seed={org.seed}
          level={orgLevel}
          pct={pct}
          overlay={
            <button className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/75 opacity-0 backdrop-blur-sm transition group-hover:opacity-100">
              <ImagePlus className="h-4 w-4 text-aqua-500" />
              <span className="font-display text-[8px] tracking-[0.2em] text-white/80">
                LOGO / UPLOAD
              </span>
            </button>
          }
        />

        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Chip accent="banana">{org.title}</Chip>
            <Chip accent="aqua">{org.kind}</Chip>
            <Chip accent="lavender">LVL {orgLevel}</Chip>
            <Chip>SINCE {org.joined}</Chip>
          </div>

          {/* the org's opening line is "we", not "I" */}
          <div className="font-display text-sm tracking-[0.3em] text-white/40">WE ARE</div>
          <h1 className="glitch font-display text-4xl leading-none font-bold tracking-tight text-white md:text-6xl">
            <Scramble text={org.name} />
          </h1>

          <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-white/65">{org.bio}</p>
        </div>

        <QrPlate url={orgUrl} />
      </div>

      <CommsRail items={orgComms} />
    </Panel>
  )
}

/* ── 02 · KPI LEDGER — where an org's level comes from ──────────────────── */

export function OrgProgression() {
  const pct = Math.round(((orgTotalXp - orgXpFloor) / (orgXpCeil - orgXpFloor)) * 100)
  const toNext = orgXpCeil - orgTotalXp

  return (
    <Panel className="lg:col-span-4" accent="aqua" delay={200} bodyClass="flex h-full flex-col">
      <PanelHead
        icon={<Sigma className="h-3.5 w-3.5" />}
        title="KPI LEDGER"
        meta={`LVL ${orgLevel}`}
        accent="aqua"
      />

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div>
          <div className="mb-2 flex items-baseline justify-between">
            <span className="font-display text-4xl leading-none font-bold text-white">
              {orgTotalXp.toLocaleString()}
              <span className="ml-1 font-data text-xs font-normal text-white/40">AURA</span>
            </span>
            <span className="font-data text-[11px] text-aqua-500">{pct}%</span>
          </div>

          <Meter pct={pct} />

          <div className="mt-2 flex justify-between font-data text-[10px] text-white/45">
            <span>LVL {orgLevel}</span>
            <span>
              {toNext.toLocaleString()} TO LVL {orgLevel + 1}
            </span>
          </div>
        </div>

        {/* every row is something the org did for its members */}
        <div className="cut-sm well divide-y divide-white/6">
          {orgXpBreakdown.map((row) => (
            <div key={row.label} className="flex items-center gap-2 px-2.5 py-1.5">
              <span
                className="h-3 w-[2px] shrink-0"
                style={{ background: ACCENT[row.accent] }}
              />
              <span className="flex-1 font-display text-[9px] tracking-[0.18em] text-white/55">
                {row.label}
              </span>
              <span className="font-data text-[10px] text-white/35">
                {row.count} × {row.rate}
              </span>
              <span className="w-14 text-right font-data text-[10px] text-white/75">
                {(row.count * row.rate).toLocaleString()}
              </span>
            </div>
          ))}
        </div>

        <p className="mt-auto font-data text-[10px] leading-relaxed text-white/40">
          ↳ members and participations are the biggest levers — an org levels by
          showing up for people, not by posting more.
        </p>
      </div>
    </Panel>
  )
}

/* ── 03 · ROSTER ────────────────────────────────────────────────────────── */

export function MembersPanel() {
  return (
    <Panel className="lg:col-span-12" accent="sky" delay={300}>
      <PanelHead
        icon={<Users className="h-3.5 w-3.5" />}
        title="MEMBERS"
        meta={`${memberCount.toLocaleString()} TOTAL`}
        accent="sky"
      />

      <div className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">
        {members.map((m) => (
          <MemberCard key={m.handle} member={m} />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-3">
        <span className="font-data text-[10px] text-white/40">
          ↳ membership is a badge this org issued — each of these people wears it
          on their own giftro
        </span>
        <a
          href="#"
          className="group flex items-center gap-1.5 font-display text-[10px] tracking-[0.2em] text-white/65 transition hover:text-sky-500"
        >
          ALL {memberCount.toLocaleString()} MEMBERS
          <ArrowUpRight className="h-3 w-3 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
        </a>
      </div>
    </Panel>
  )
}

function MemberCard({ member: m }: { member: Member }) {
  const accent = MEMBER_ACCENT[m.role]
  return (
    <a
      href="#"
      style={{ '--accent': ACCENT[accent] } as React.CSSProperties}
      className="slab cut-sm group relative flex items-center gap-3 overflow-hidden p-2.5 pl-4"
    >
      <span className="tick absolute inset-y-0 left-0 w-[2px]" />
      <div className="hex h-9 w-9 shrink-0 overflow-hidden bg-black">
        <GlyphArt seed={m.seed} className="h-full w-full" shapes={4} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate font-display text-[12px] font-semibold tracking-[0.12em] text-white">
          {m.name}
        </div>
        <div className="flex items-center gap-1.5 font-data text-[9px] tracking-widest">
          <span style={{ color: ACCENT[accent] }}>{m.role}</span>
          <span className="text-white/25">giftro.fun/{m.handle}</span>
        </div>
      </div>
      <span className="flex shrink-0 items-center gap-1 font-data text-[10px] text-white/40">
        <BadgeCheck className="h-3 w-3" />
        {m.badges}
      </span>
    </a>
  )
}

/* ── 04 · EVENTS → PROOF OF ATTENDANCE ──────────────────────────────────── */

export function EventsPanel() {
  const issued = events.reduce((n, e) => n + e.issued, 0)

  return (
    <Panel className="lg:col-span-8" accent="lavender" delay={340}>
      <PanelHead
        icon={<CalendarDays className="h-3.5 w-3.5" />}
        title="PROOF OF ATTENDANCE"
        meta={`${participations} / ${issued} CLAIMED`}
        accent="lavender"
      />

      <div className="border-b border-white/8 px-4 py-2.5 font-data text-[10px] text-white/45">
        Not a calendar. Each row is an event this org already ran, and the proof
        it minted for the people who were there.
      </div>

      <div className="grid gap-2 p-3 md:grid-cols-2">
        {events.map((e) => (
          <EventCard key={e.id} event={e} />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-3">
        <span className="font-data text-[10px] text-white/40">
          ↳ unclaimed proofs stay open — attendees can claim them any time
        </span>
        <GhostButton accent="lavender">
          <Stamp className="h-3 w-3" /> ISSUE ATTENDANCE
        </GhostButton>
      </div>
    </Panel>
  )
}

function EventCard({ event: e }: { event: OrgEvent }) {
  const pct = Math.round((e.claimed / e.issued) * 100)

  return (
    <div
      style={{ '--accent': ACCENT[e.accent] } as React.CSSProperties}
      className="slab cut-sm relative overflow-hidden p-3 pl-4"
    >
      <span className="tick absolute inset-y-0 left-0 w-[2px]" />

      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-display text-[13px] font-semibold tracking-[0.12em] text-white">
            {e.name}
          </h3>
          <div className="flex items-center gap-2 font-data text-[9px] tracking-widest text-white/35">
            <span>{e.venue}</span>
            <span>·</span>
            <span>{e.date}</span>
          </div>
        </div>
        <Icon name="MapPin" className="h-3.5 w-3.5" style={{ color: ACCENT[e.accent] }} />
      </div>

      <div className="mt-3 flex items-baseline justify-between font-data text-[10px]">
        <span className="text-white/45">
          <span className="text-sm text-white">{e.claimed}</span> of {e.issued} claimed
        </span>
        <span style={{ color: ACCENT[e.accent] }}>{pct}%</span>
      </div>

      <div className="well cut-sm mt-1.5 h-1.5 w-full">
        <div
          className="h-full"
          style={{
            width: `${pct}%`,
            background: `linear-gradient(90deg, ${ACCENT[e.accent]}, color-mix(in srgb, ${ACCENT[e.accent]} 40%, transparent))`,
            boxShadow: `0 0 10px -2px ${ACCENT[e.accent]}`,
          }}
        />
      </div>
    </div>
  )
}

/* ── 05 · ISSUED BADGES ─────────────────────────────────────────────────── */

export function IssuancePanel() {
  const rows = [
    {
      kind: 'MEMBERSHIP',
      icon: 'IdCard',
      accent: 'sky' as const,
      count: memberCount,
      blurb: 'people this org vouches for',
    },
    {
      kind: 'ATTENDANCE',
      icon: 'MapPin',
      accent: 'aqua' as const,
      count: participations,
      blurb: 'proofs claimed across all events',
    },
    {
      kind: 'AWARD',
      icon: 'Trophy',
      accent: 'banana' as const,
      count: awardsIssued,
      blurb: 'bounties, prizes and honours given out',
    },
  ]

  return (
    <Panel className="lg:col-span-4" accent="banana" delay={380} bodyClass="flex h-full flex-col">
      <PanelHead
        icon={<Stamp className="h-3.5 w-3.5" />}
        title="ISSUED"
        meta="COMING SOON"
        accent="banana"
      />

      <div className="flex flex-1 flex-col gap-2 p-3">
        {rows.map((r) => (
          <div
            key={r.kind}
            style={{ '--accent': ACCENT[r.accent] } as React.CSSProperties}
            className="slab cut-sm relative flex items-center gap-3 overflow-hidden p-3 pl-4"
          >
            <span className="tick absolute inset-y-0 left-0 w-[2px]" />
            <Icon name={r.icon} className="h-4 w-4" style={{ color: ACCENT[r.accent] }} />
            <div className="min-w-0 flex-1">
              <div
                className="font-display text-[10px] tracking-[0.2em]"
                style={{ color: ACCENT[r.accent] }}
              >
                {r.kind}
              </div>
              <div className="font-data text-[9px] text-white/35">{r.blurb}</div>
            </div>
            <span className="font-display text-xl leading-none font-bold text-white">
              {r.count.toLocaleString()}
            </span>
          </div>
        ))}

        <p className="mt-auto font-data text-[10px] leading-relaxed text-white/40">
          ↳ everything issued here lands on a member's giftro as a badge they claim
          — like a POAP, but it says who vouched.
        </p>
      </div>
    </Panel>
  )
}

/* ── 06 · ORG QUEST LOG ─────────────────────────────────────────────────── */

export function OrgQuestLog() {
  return (
    <Panel className="lg:col-span-12" accent="pink" delay={420}>
      <PanelHead
        icon={<ScrollText className="h-3.5 w-3.5" />}
        title="QUEST LOG"
        meta={`${orgQuests.length} PINNED`}
        accent="pink"
      />

      <div className="grid gap-2 p-3 md:grid-cols-2 xl:grid-cols-4">
        {orgQuests.map((q) => (
          <QuestCard key={q.id} quest={q} />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-3">
        <span className="font-data text-[10px] text-white/40">
          ↳ an org posts what it builds, exactly like a person does
        </span>
        <GhostButton accent="aqua">
          <Plus className="h-3 w-3" /> ADD QUEST
        </GhostButton>
      </div>
    </Panel>
  )
}

/* ── 07 · FOOTER ────────────────────────────────────────────────────────── */

export function OrgShareStrip() {
  return (
    <Panel className="lg:col-span-12" accent="sky" delay={460}>
      <div className="flex flex-col items-center justify-between gap-4 p-4 md:flex-row">
        <div className="flex items-center gap-3">
          <span className="blip mt-0.5 h-2 w-2 rounded-full bg-aqua-500 text-aqua-500" />
          <div>
            <div className="font-display text-[11px] tracking-[0.24em] text-white/80">
              ORG GIFTRO IS PUBLIC
            </div>
            <div className="font-data text-[10px] text-white/45">
              anyone can read it · only the org can issue from it
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          <GhostButton className="px-4 py-2 text-[11px]" accent="sky">
            <Share2 className="h-3.5 w-3.5" /> SHARE GIFTRO
          </GhostButton>
          <button className="cut-sm flex items-center gap-2 bg-gradient-to-r from-aqua-500 via-sky-500 to-lavender-500 px-4 py-2 font-display text-[11px] font-semibold tracking-[0.2em] text-black transition hover:brightness-110">
            <Sparkles className="h-3.5 w-3.5" /> INVITE MEMBERS
          </button>
        </div>
      </div>
    </Panel>
  )
}
