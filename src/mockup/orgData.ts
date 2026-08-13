// Organisation sheet — the issuer side of the same object model.
//
// An org writes its own quests exactly like an individual does, and on top of
// that it ISSUES things: memberships, proof-of-attendance and awards. Those
// issued badges are what would show up on an individual's sheet. Events here
// are not a listing — each one exists so attendance can be proven afterwards,
// which is why the only numbers we show per event are how many proofs were
// issued and claimed.
//
// None of members / events / issuance exists in the schema, deliberately: it
// is heading on-chain as batch-minted soulbound tokens. So this stays a design
// exploration with no data path, and /[handle] renders an ORG from the columns
// that do exist rather than inventing a member count.

import { getDefaultConfig } from '../lib/animationEngine'
import type { AnimationConfig } from '../lib/types'
import type { Quest } from '../lib/db/quest'
import { QUEST_XP } from '../lib/sheet/view'
import type { AccentName } from '../components/sheet/ui'
import { makeQuest } from './fixture'

export const org = {
  name: 'SUPERTEAM THAILAND',
  handle: 'superteam-th',
  title: 'ORGANISATION',
  kind: 'REGIONAL GUILD',
  joined: 'FEB 2024',
  seed: 4412,
  bio: 'The Thai chapter of Superteam. We run the workshops, the calls and the bounties that turn people here into people who ship on Solana.',
}

export const orgUrl = `giftro.dev/${org.handle}`

/* ── Comms ──────────────────────────────────────────────────────────────── */

export const orgComms = [
  { icon: 'SolMark', label: 'SNS', handle: 'superteamth.sol', tone: 'aqua' as AccentName },
  { icon: 'EthMark', label: 'ENS', handle: 'superteamth.eth', tone: 'sky' as AccentName },
  { icon: 'Twitter', label: 'X', handle: 'SuperteamTH', tone: 'sky' as AccentName },
  { icon: 'Send', label: 'TELEGRAM', handle: 'superteamth', tone: 'aqua' as AccentName },
  { icon: 'Github', label: 'GITHUB', handle: 'superteam-th', tone: 'lavender' as AccentName },
  { icon: 'Globe', label: 'SITE', handle: 'th.superteam.fun', tone: 'banana' as AccentName },
]

/* ── Quests — same shape as an individual's ─────────────────────────────── */

const ORG_ID = 'fixture-superteam-th'

export const orgQuests: Quest[] = [
  makeQuest(ORG_ID, {
    id: 'st-bounty-board',
    title: 'BOUNTY BOARD',
    type: 'PROJECT',
    status: 'LIVE',
    blurb: 'Where Thai builders find paid work from Solana teams.',
    stack: ['Next', 'Solana Pay'],
    link: 'th.superteam.fun/bounties',
    datedOn: '2025-01-01',
  }),
  makeQuest(ORG_ID, {
    id: 'st-onboarding',
    title: 'SOLANA IN THAI',
    type: 'CONTENT',
    status: 'LIVE',
    blurb: 'The core developer docs, translated and kept current.',
    stack: ['Docs'],
    link: 'th.superteam.fun/docs',
    datedOn: '2025-08-01',
  }),
  makeQuest(ORG_ID, {
    id: 'st-grants',
    title: 'CHAPTER GRANTS',
    type: 'PROJECT',
    status: 'LIVE',
    blurb: 'Small, fast grants for members shipping their first product.',
    stack: ['Squads', 'Realms'],
    link: 'th.superteam.fun/grants',
    datedOn: '2026-03-01',
  }),
  makeQuest(ORG_ID, {
    id: 'st-recap',
    title: 'BANGKOK BUILDER REPORT',
    type: 'CONTENT',
    status: 'SHIPPED',
    blurb: 'What the chapter shipped this year, with the numbers.',
    stack: ['Essay'],
    link: 'th.superteam.fun/report',
    datedOn: '2026-07-01',
  }),
]

/* ── Events → proof of attendance ───────────────────────────────────────── */

export type OrgEvent = {
  id: string
  name: string
  venue: string
  date: string
  issued: number
  claimed: number
  accent: AccentName
}

export const events: OrgEvent[] = [
  {
    id: 'magicblock',
    name: 'MAGICBLOCK WORKSHOP',
    venue: 'BANGKOK',
    date: 'APR 2026',
    issued: 64,
    claimed: 51,
    accent: 'aqua',
  },
  {
    id: 'call-1',
    name: 'COMMUNITY CALL #1',
    venue: 'REMOTE',
    date: 'MAY 2026',
    issued: 120,
    claimed: 88,
    accent: 'sky',
  },
  {
    id: 'hack-th',
    name: 'HACK BANGKOK',
    venue: 'TRUE DIGITAL PARK',
    date: 'JUN 2026',
    issued: 180,
    claimed: 147,
    accent: 'lavender',
  },
  {
    id: 'meetup-cnx',
    name: 'CHIANG MAI MEETUP',
    venue: 'CHIANG MAI',
    date: 'JUL 2026',
    issued: 42,
    claimed: 33,
    accent: 'pink',
  },
]

/* ── Members ────────────────────────────────────────────────────────────── */

export type Member = {
  handle: string
  name: string
  role: 'LEAD' | 'CORE' | 'MEMBER'
  seed: number
  badges: number
}

export const members: Member[] = [
  { handle: 'niraj', name: 'NIRAJ KAMDAR', role: 'CORE', seed: 7231, badges: 5 },
  { handle: 'ploy', name: 'PLOY S.', role: 'LEAD', seed: 1187, badges: 9 },
  { handle: 'krit', name: 'KRIT W.', role: 'CORE', seed: 3341, badges: 6 },
  { handle: 'mint', name: 'MINT P.', role: 'MEMBER', seed: 5520, badges: 3 },
  { handle: 'bank', name: 'BANK T.', role: 'MEMBER', seed: 8814, badges: 2 },
  { handle: 'fah', name: 'FAH R.', role: 'CORE', seed: 2276, badges: 7 },
  { handle: 'oat', name: 'OAT N.', role: 'MEMBER', seed: 6693, badges: 4 },
  { handle: 'june', name: 'JUNE K.', role: 'MEMBER', seed: 4408, badges: 1 },
]

export const MEMBER_ACCENT: Record<Member['role'], AccentName> = {
  LEAD: 'banana',
  CORE: 'aqua',
  MEMBER: 'steel',
}

/** Headline number — the roster shows a sample, not all of them. */
export const memberCount = 214

/* ── XP ─────────────────────────────────────────────────────────────────────
   Same idea as the individual sheet: flat rates, no modifiers, so an org can
   work out where its level came from without a spreadsheet. Everything an org
   scores is something it did FOR its members.                              */

export const ORG_XP = {
  PROJECT: QUEST_XP.PROJECT, // 500 — same as anyone else
  CONTENT: QUEST_XP.CONTENT, // 300
  EVENT: 400, // per event run
  MEMBER: 50, // per member on the roster
  PARTICIPATION: 20, // per attendance proof actually claimed
  AWARD: 100, // per award issued to a member
} as const

export const awardsIssued = 26

export const participations = events.reduce((n, e) => n + e.claimed, 0)

export const orgXpBreakdown = [
  {
    label: 'PROJECT QUESTS',
    count: orgQuests.filter((q) => q.type === 'PROJECT').length,
    rate: ORG_XP.PROJECT,
    accent: 'aqua' as AccentName,
  },
  {
    label: 'CONTENT QUESTS',
    count: orgQuests.filter((q) => q.type === 'CONTENT').length,
    rate: ORG_XP.CONTENT,
    accent: 'pink' as AccentName,
  },
  {
    label: 'EVENTS RUN',
    count: events.length,
    rate: ORG_XP.EVENT,
    accent: 'lavender' as AccentName,
  },
  {
    label: 'MEMBERS',
    count: memberCount,
    rate: ORG_XP.MEMBER,
    accent: 'sky' as AccentName,
  },
  {
    label: 'PARTICIPATIONS',
    count: participations,
    rate: ORG_XP.PARTICIPATION,
    accent: 'aqua' as AccentName,
  },
  {
    label: 'AWARDS ISSUED',
    count: awardsIssued,
    rate: ORG_XP.AWARD,
    accent: 'banana' as AccentName,
  },
]

export const orgTotalXp = orgXpBreakdown.reduce((sum, r) => sum + r.count * r.rate, 0)

/** Orgs level on a coarser curve — they have far more levers than a person. */
export const ORG_XP_PER_LEVEL = 5000
export const orgLevel = Math.floor(orgTotalXp / ORG_XP_PER_LEVEL) + 1
export const orgXpFloor = (orgLevel - 1) * ORG_XP_PER_LEVEL
export const orgXpCeil = orgLevel * ORG_XP_PER_LEVEL

/* ── Banner ─────────────────────────────────────────────────────────────── */

/** "We are …" instead of "I am …". Module-level so the reference is stable. */
export const orgBannerConfig: AnimationConfig = {
  ...getDefaultConfig(),
  introText: 'Hey there! We are',
  name: 'Superteam Thailand',
  role: "Solana's Thai chapter",
  background: {
    type: 'matrix',
    color: '#00f5d4',
    width: 800,
    height: 200,
  },
}
