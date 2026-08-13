// Everything the sheet displays that is NOT stored: XP, level, pinning,
// and the display strings. All of it is derived at read time, on purpose —
// the migration notes explain why storing XP would put a cache-invalidation
// problem inside the database.
//
// Pure functions only. No React, no D1. The sheet components take the output
// of this module as props, which is what makes both of them testable.

import type { Profile } from '../db/profile'
import type { Quest } from '../db/quest'
import type { QuestStatus, QuestType } from '../validation/quest'

/* ── XP and levelling ───────────────────────────────────────────────────── */

/** Flat rates, no modifiers — you should be able to do the maths in your head. */
export const QUEST_XP: Record<QuestType, number> = {
  PROJECT: 500,
  CONTENT: 300,
}

export const XP_PER_LEVEL = 1000

/** Only this many quests render on the sheet; the rest live on the quest log. */
export const PINNED_LIMIT = 6

export const questXp = (quest: Pick<Quest, 'type'>): number => QUEST_XP[quest.type]

export type Progression = {
  totalXp: number
  level: number
  xpFloor: number
  xpCeil: number
  /** 0–1, for the avatar ring. */
  fraction: number
  /** 0–100, rounded, for the readout. */
  percent: number
  toNext: number
  projects: number
  content: number
}

/**
 * Every quest counts, pinned or not — pinning is curation, not scoring, so an
 * org cannot inflate anyone's level and neither can hiding a quest deflate it.
 */
export function deriveProgression(quests: readonly Quest[]): Progression {
  const totalXp = quests.reduce((sum, quest) => sum + questXp(quest), 0)
  const level = Math.floor(totalXp / XP_PER_LEVEL) + 1
  const xpFloor = (level - 1) * XP_PER_LEVEL
  const earned = totalXp - xpFloor

  return {
    totalXp,
    level,
    xpFloor,
    xpCeil: level * XP_PER_LEVEL,
    fraction: earned / XP_PER_LEVEL,
    percent: Math.round((earned / XP_PER_LEVEL) * 100),
    toNext: level * XP_PER_LEVEL - totalXp,
    projects: quests.filter((quest) => quest.type === 'PROJECT').length,
    content: quests.filter((quest) => quest.type === 'CONTENT').length,
  }
}

/** Relies on the DB's `pinned DESC, sort, created_at` ordering being preserved. */
export function pinnedQuests(quests: readonly Quest[]): Quest[] {
  return quests.filter((quest) => quest.pinned).slice(0, PINNED_LIMIT)
}

/* ── Display strings ────────────────────────────────────────────────────── */

const MONTHS = [
  'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
  'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
]

/**
 * `2021-03-14` → `MAR 2021`. Parsed as a string rather than through `Date`
 * deliberately: `new Date('2021-03-01')` is UTC midnight, which renders as
 * FEB for anyone west of Greenwich. A stored date is a date, not an instant.
 */
export function formatMonth(iso: string | null): string | null {
  if (!iso) return null

  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(iso)
  if (!match) return null

  const month = Number(match[2])
  if (month < 1 || month > 12) return null

  return `${MONTHS[month - 1]} ${match[1]}`
}

/** The column stays underscored to match the CHECK; the space is a view concern. */
export function statusLabel(status: QuestStatus): string {
  return status === 'IN_PROGRESS' ? 'IN PROGRESS' : status
}

/**
 * An undated quest still in progress is the one case with something to say —
 * it is in flight. An undated quest that shipped just has no date.
 */
export function questDateLabel(quest: Pick<Quest, 'datedOn' | 'status'>): string {
  const month = formatMonth(quest.datedOn)
  if (month) return month
  return quest.status === 'IN_PROGRESS' ? 'IN FLIGHT' : ''
}

/**
 * `link` is stored exactly as typed (`github.com/x`), so anything putting it in
 * an href has to add the scheme. Prefixing is also what makes this safe: the
 * result always starts with `https://`, so a stored `javascript:` payload that
 * predates validation becomes a broken link rather than an executable one.
 */
export function questHref(link: string | null): string | null {
  if (!link) return null
  return /^https?:\/\//i.test(link) ? link : `https://${link}`
}

/** Host-ish prefix of a bare link, for the card's trailing label. */
export function linkLabel(link: string | null): string {
  if (!link) return ''
  return link.replace(/^https?:\/\//i, '').split('/')[0]
}

/* ── Comms ──────────────────────────────────────────────────────────────── */

/**
 * Comms store a bare handle, not a URL, because the sheet shows `Niraj-Kamdar`
 * rather than `github.com/Niraj-Kamdar` — that was the whole point of the icon
 * rail. The URL therefore has to be reconstructed from the label.
 */
const COMM_PREFIX: Record<string, string> = {
  GITHUB: 'https://github.com/',
  X: 'https://x.com/',
  TWITTER: 'https://x.com/',
  TELEGRAM: 'https://t.me/',
  INSTAGRAM: 'https://instagram.com/',
  YOUTUBE: 'https://youtube.com/@',
  LINKEDIN: 'https://linkedin.com/in/',
  TIKTOK: 'https://tiktok.com/@',
  FACEBOOK: 'https://facebook.com/',
  MAIL: 'mailto:',
  EMAIL: 'mailto:',
}

/**
 * The comm kinds the edit form offers. Kept beside COMM_PREFIX so a label the
 * form can produce always has a matching URL rule — the two drifting apart is
 * exactly how you end up with a rail of unclickable chips.
 *
 * `tone` is a plain string because `Comm.tone` is; the sheet narrows it to an
 * accent when it renders, falling back by position for anything unrecognised.
 */
export const COMM_PRESETS: readonly {
  label: string
  icon: string
  tone: string
  placeholder: string
}[] = [
  // Ordered by how much each one actually carries in crypto: X and Telegram
  // are where the conversation happens, GitHub is the proof for builders, and
  // a wallet name is an identity rather than a profile page. The web2 socials
  // trail because a sheet linking to them is the exception, not the rule.
  { label: 'X', icon: 'XMark', tone: 'sky', placeholder: 'your-handle' },
  { label: 'TELEGRAM', icon: 'TelegramMark', tone: 'aqua', placeholder: 'your-handle' },
  { label: 'GITHUB', icon: 'GithubMark', tone: 'lavender', placeholder: 'your-username' },
  { label: 'SNS', icon: 'SolMark', tone: 'aqua', placeholder: 'you.sol' },
  { label: 'ENS', icon: 'EthMark', tone: 'sky', placeholder: 'you.eth' },
  { label: 'SITE', icon: 'Globe', tone: 'banana', placeholder: 'you.dev' },
  { label: 'MAIL', icon: 'Mail', tone: 'lavender', placeholder: 'gm@you.dev' },
  { label: 'YOUTUBE', icon: 'YoutubeMark', tone: 'pink', placeholder: 'your-channel' },
  { label: 'LINKEDIN', icon: 'LinkedinMark', tone: 'sky', placeholder: 'your-name' },
  { label: 'INSTAGRAM', icon: 'InstagramMark', tone: 'pink', placeholder: 'your-handle' },
  { label: 'TIKTOK', icon: 'TiktokMark', tone: 'pink', placeholder: 'your-handle' },
  { label: 'FACEBOOK', icon: 'FacebookMark', tone: 'sky', placeholder: 'your-name' },
]

const PRESET_ICONS: Record<string, string> = Object.fromEntries(
  COMM_PRESETS.map((preset) => [preset.label, preset.icon]),
)

/**
 * The mark to draw for a comm, resolved from its label rather than the `icon`
 * string on the row.
 *
 * Rows written before this carry a component name in the database — `Github`,
 * `Twitter`, `Send` — which quietly broke the moment those components were
 * renamed. A label is a stable key and the column is display-only, so the
 * label wins and the stored `icon` is only a fallback for labels we don't know.
 */
export function commIcon(comm: { label: string; icon?: string }): string {
  return PRESET_ICONS[comm.label.trim().toUpperCase()] ?? comm.icon ?? 'Globe'
}

/**
 * `null` means "render as text, not a link". SNS (`niraj.sol`) and ENS
 * (`niraj.eth`) names resolve on-chain and have no canonical web page, so
 * inventing a resolver URL for them would be a guess pointed at a third party.
 */
export function commHref(comm: { label: string; handle: string }): string | null {
  const handle = comm.handle.trim()
  if (!handle) return null

  // Someone pasted a full URL into the handle field; respect it.
  if (/^https?:\/\//i.test(handle)) return handle

  const prefix = COMM_PREFIX[comm.label.trim().toUpperCase()]
  if (prefix) return `${prefix}${handle.replace(/^@/, '')}`

  // A bare domain is addressable on its own — `niraj.dev` under a SITE label.
  // A bare word (`niraj.sol` aside) is not, so it stays text.
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(handle) && !/\.(sol|eth)$/i.test(handle)) {
    return `https://${handle}`
  }

  return null
}

/* ── Identity ───────────────────────────────────────────────────────────── */

/**
 * The portrait needs a number and `seed` is nullable, so an unseeded profile
 * falls back to a hash of its handle: stable across renders and across
 * machines, which a random default would not be.
 */
export function avatarSeed(profile: Pick<Profile, 'seed' | 'handle'>): number {
  if (profile.seed !== null) return profile.seed

  // FNV-1a.
  let hash = 0x811c9dc5
  for (let i = 0; i < profile.handle.length; i += 1) {
    hash ^= profile.handle.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** What the sheet, the QR code and the share strip all point at. */
export function profileUrl(handle: string): string {
  return `giftro.dev/${handle}`
}

/**
 * Version stamp for a rendered sheet. `rev` is bumped by every write that
 * changes what the profile renders — quest writes included, in the same batch —
 * so the pair is a complete stamp and a repeat visit can be answered with a 304.
 *
 * Weak, because two responses at the same `rev` are semantically identical but
 * not guaranteed byte-identical.
 */
export function profileEtag(profile: Pick<Profile, 'handle' | 'rev'>): string {
  return `W/"${profile.handle}-${profile.rev}"`
}
