// Placeholder data for the character sheet design exploration.
// Everything here is SELF-POSTED — the user types it. Nothing is derived from
// a wallet, an indexer, or any third-party API. The one future exception is
// achievements, which third parties issue and the user claims (see below).

import { getDefaultConfig } from '../lib/animationEngine'
import type { AnimationConfig } from '../lib/types'
import type { AccentName } from './ui'

export const identity = {
  name: 'NIRAJ KAMDAR',
  handle: 'niraj',
  title: 'BUILDER',
  joined: 'MAR 2021',
  avatarSource: 'Mad Lads #4021',
  bio: 'Building small sharp tools for people who live in a terminal.',
}

export const profileUrl = `giftro.dev/${identity.handle}`

/* ── Quests ───────────────────────────────────────────────────────────────
   A quest is a thing the user made and chose to show off. Two types, flat
   rates, no modifiers — you should be able to do the maths in your head.   */

export type QuestType = 'PROJECT' | 'CONTENT'
export type QuestStatus = 'LIVE' | 'SHIPPED' | 'IN PROGRESS'

export type Quest = {
  id: string
  title: string
  type: QuestType
  status: QuestStatus
  blurb: string
  stack: string[]
  link: string
  date: string
  pinned: boolean
}

export const QUEST_XP: Record<QuestType, number> = {
  PROJECT: 500,
  CONTENT: 300,
}

export const QUEST_ICON: Record<QuestType, string> = {
  PROJECT: 'Rocket',
  CONTENT: 'PenLine',
}

export const QUEST_ACCENT: Record<QuestType, AccentName> = {
  PROJECT: 'aqua',
  CONTENT: 'pink',
}

/** Only PINNED_LIMIT quests show on the sheet — the rest live on /quests. */
export const PINNED_LIMIT = 6

export const quests: Quest[] = [
  {
    id: 'giftro',
    title: 'GIFTRO',
    type: 'PROJECT',
    status: 'LIVE',
    blurb: 'Animated typing-intro GIFs for GitHub READMEs.',
    stack: ['React', 'Canvas', 'gif.js'],
    link: 'github.com/Niraj-Kamdar/giftro',
    date: 'AUG 2026',
    pinned: true,
  },
  {
    id: 'polywrap',
    title: 'POLYWRAP SDK',
    type: 'PROJECT',
    status: 'SHIPPED',
    blurb: 'Portable, language-agnostic packages for web3 clients.',
    stack: ['Rust', 'WASM', 'TS'],
    link: 'github.com/polywrap/toolchain',
    date: 'JAN 2024',
    pinned: true,
  },
  {
    id: 'sheetforge',
    title: 'SHEETFORGE',
    type: 'PROJECT',
    status: 'IN PROGRESS',
    blurb: 'Character sheets you fill in yourself, rendered as a shareable page.',
    stack: ['Solana', 'Workers', 'D1'],
    link: 'github.com/Niraj-Kamdar/sheetforge',
    date: 'IN FLIGHT',
    pinned: true,
  },
  {
    id: 'wasm-post',
    title: 'WASM WITHOUT THE HYPE',
    type: 'CONTENT',
    status: 'SHIPPED',
    blurb: 'What actually gets faster when you compile to WebAssembly.',
    stack: ['Essay'],
    link: 'niraj.dev/wasm-without-the-hype',
    date: 'MAR 2025',
    pinned: true,
  },
  {
    id: 'terminal-talk',
    title: 'TOOLS FOR TERMINAL PEOPLE',
    type: 'CONTENT',
    status: 'SHIPPED',
    blurb: 'Talk on building CLI-first developer tools that people keep using.',
    stack: ['Talk'],
    link: 'youtube.com/watch?v=xxxx',
    date: 'NOV 2025',
    pinned: true,
  },
  {
    id: 'gif-v2',
    title: 'GIFTRO v2.0',
    type: 'PROJECT',
    status: 'SHIPPED',
    blurb: 'Time-based animation engine, custom backgrounds, smaller GIFs.',
    stack: ['Release'],
    link: 'github.com/Niraj-Kamdar/giftro/releases',
    date: 'JUL 2026',
    pinned: true,
  },
  // ── below the fold: lives on the dedicated /quests page ──
  {
    id: 'rustconf-notes',
    title: 'RUSTCONF FIELD NOTES',
    type: 'CONTENT',
    status: 'SHIPPED',
    blurb: 'Three days of talks, condensed into what actually changed my mind.',
    stack: ['Essay'],
    link: 'niraj.dev/rustconf-notes',
    date: 'SEP 2025',
    pinned: false,
  },
  {
    id: 'dotfiles',
    title: 'DOTFILES',
    type: 'PROJECT',
    status: 'LIVE',
    blurb: 'A terminal setup that survives a laptop migration.',
    stack: ['Zsh', 'Nix'],
    link: 'github.com/Niraj-Kamdar/dotfiles',
    date: 'MAY 2023',
    pinned: false,
  },
]

export const pinnedQuests = quests.filter((q) => q.pinned).slice(0, PINNED_LIMIT)

/* ── XP / levelling ─────────────────────────────────────────────────────── */

export const XP_PER_LEVEL = 1000

export const questXp = (q: Quest): number => QUEST_XP[q.type]

/** Every quest counts, pinned or not. Pinning is curation, not scoring. */
export const totalXp = quests.reduce((sum, q) => sum + questXp(q), 0)
export const level = Math.floor(totalXp / XP_PER_LEVEL) + 1
export const xpFloor = (level - 1) * XP_PER_LEVEL
export const xpCeil = level * XP_PER_LEVEL

/* ── Badges (issuance not built yet) ──────────────────────────────────────
   The one part of the sheet the user does NOT write. Organisations issue
   memberships, proof-of-attendance and awards; individuals claim them and
   choose which to wear. Grouped by issuing org, because "who vouched for
   you" is the load-bearing fact — this is not an event listing.           */

export type BadgeKind = 'MEMBERSHIP' | 'ATTENDANCE' | 'AWARD'

export type Badge = {
  kind: BadgeKind
  label: string
  date: string
}

export const BADGE_ICON: Record<BadgeKind, string> = {
  MEMBERSHIP: 'IdCard',
  ATTENDANCE: 'MapPin',
  AWARD: 'Trophy',
}

export const BADGE_ACCENT: Record<BadgeKind, AccentName> = {
  MEMBERSHIP: 'sky',
  ATTENDANCE: 'aqua',
  AWARD: 'banana',
}

export const badgeKindBlurb: Record<BadgeKind, string> = {
  MEMBERSHIP: 'an org vouches you are one of theirs',
  ATTENDANCE: 'proof you were actually there',
  AWARD: 'issued for something you won',
}

export type BadgeWallEntry = {
  org: string
  handle: string
  accent: AccentName
  seed: number
  since: string
  badges: Badge[]
}

/** Illustrative only — issuance is not live, so the UI labels it as such. */
export const badgeWall: BadgeWallEntry[] = [
  {
    org: 'SUPERTEAM THAILAND',
    handle: 'superteam-th',
    accent: 'aqua',
    seed: 4412,
    since: 'FEB 2025',
    badges: [
      { kind: 'MEMBERSHIP', label: 'MEMBER', date: 'FEB 2025' },
      { kind: 'ATTENDANCE', label: 'MAGICBLOCK WORKSHOP', date: 'APR 2026' },
      { kind: 'ATTENDANCE', label: 'COMMUNITY CALL #1', date: 'MAY 2026' },
      { kind: 'AWARD', label: 'BOUNTY WINNER', date: 'JUN 2026' },
      { kind: 'AWARD', label: 'HACKATHON PRIZE', date: 'JUL 2026' },
    ],
  },
  {
    org: 'ISLAND DAO',
    handle: 'islanddao',
    accent: 'lavender',
    seed: 9182,
    since: 'JAN 2026',
    badges: [
      { kind: 'MEMBERSHIP', label: 'MEMBER', date: 'JAN 2026' },
      { kind: 'ATTENDANCE', label: 'ISLAND DAO v4 — KOH SAMUI', date: 'MAR 2026' },
      { kind: 'AWARD', label: 'MOST APPS SHIPPED', date: 'MAR 2026' },
    ],
  },
]

export const badgeCount = badgeWall.reduce((n, o) => n + o.badges.length, 0)

/* ── Comms ──────────────────────────────────────────────────────────────── */

export const comms = [
  { icon: 'SolMark', label: 'SNS', handle: 'niraj.sol', tone: 'aqua' as AccentName },
  { icon: 'EthMark', label: 'ENS', handle: 'niraj.eth', tone: 'sky' as AccentName },
  { icon: 'Github', label: 'GITHUB', handle: 'Niraj-Kamdar', tone: 'lavender' as AccentName },
  { icon: 'Twitter', label: 'X', handle: '0xkniraj', tone: 'sky' as AccentName },
  { icon: 'Send', label: 'TELEGRAM', handle: 'kniraj', tone: 'aqua' as AccentName },
  { icon: 'Instagram', label: 'INSTAGRAM', handle: 'niraj.exe', tone: 'pink' as AccentName },
  { icon: 'Globe', label: 'SITE', handle: 'niraj.dev', tone: 'banana' as AccentName },
  { icon: 'Mail', label: 'MAIL', handle: 'gm@niraj.dev', tone: 'lavender' as AccentName },
]

/* ── Banner ─────────────────────────────────────────────────────────────── */

/**
 * The real Giftro animation config powering the banner panel. Module-level so
 * the reference stays stable — useAnimationFrames resets on config identity.
 */
export const bannerConfig: AnimationConfig = {
  ...getDefaultConfig(),
  introText: "Hey there! I am",
  name: 'Niraj Kamdar',
  role: 'Software Engineer',
  background: {
    type: 'particle',
    color: '#9b5de5',
    width: 800,
    height: 200,
  },
}
