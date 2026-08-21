// Placeholder records for the design loop at /preview.
//
// These are real `Profile` and `Quest` values, not a parallel display shape —
// that is the point of them. If the sheet renders these it renders D1 rows,
// because they are the same type.

import type { Profile } from '../lib/db/profile'
import type { Quest } from '../lib/db/quest'
import { getDefaultConfig } from '../lib/animationEngine'

const FIXED = '2026-08-01T00:00:00.000Z'

let sequence = 0

/** Fills in the bookkeeping columns so a fixture only states what it means to. */
export function makeQuest(
  profileId: string,
  fields: Pick<Quest, 'id' | 'type' | 'status' | 'title' | 'blurb' | 'stack' | 'link' | 'datedOn'> &
    Partial<Pick<Quest, 'pinned'>>,
): Quest {
  sequence += 1
  return {
    profileId,
    pinned: true,
    sort: sequence,
    createdAt: FIXED,
    updatedAt: FIXED,
    ...fields,
  }
}

const PROFILE_ID = 'fixture-niraj'

export const fixtureQuests: Quest[] = [
  makeQuest(PROFILE_ID, {
    id: 'giftro',
    title: 'GIFTRO',
    type: 'PROJECT',
    status: 'SHIPPED',
    blurb: 'Animated typing-intro GIFs for GitHub READMEs.',
    stack: ['React', 'Canvas', 'gif.js'],
    link: 'github.com/Niraj-Kamdar/giftro',
    datedOn: '2026-08-01',
  }),
  makeQuest(PROFILE_ID, {
    id: 'polywrap',
    title: 'POLYWRAP SDK',
    type: 'PROJECT',
    status: 'SHIPPED',
    blurb: 'Portable, language-agnostic packages for web3 clients.',
    stack: ['Rust', 'WASM', 'TS'],
    link: 'github.com/polywrap/toolchain',
    datedOn: '2024-01-01',
  }),
  makeQuest(PROFILE_ID, {
    id: 'sheetforge',
    title: 'SHEETFORGE',
    type: 'PROJECT',
    status: 'IN_PROGRESS',
    blurb: 'Character sheets you fill in yourself, rendered as a shareable page.',
    stack: ['Solana', 'Workers', 'D1'],
    link: 'github.com/Niraj-Kamdar/sheetforge',
    // Undated and in progress — this is the row that renders as IN FLIGHT.
    datedOn: null,
  }),
  makeQuest(PROFILE_ID, {
    id: 'wasm-post',
    title: 'WASM WITHOUT THE HYPE',
    type: 'CONTENT',
    status: 'SHIPPED',
    blurb: 'What actually gets faster when you compile to WebAssembly.',
    stack: ['Essay'],
    link: 'niraj.dev/wasm-without-the-hype',
    datedOn: '2025-03-01',
  }),
  makeQuest(PROFILE_ID, {
    id: 'terminal-talk',
    title: 'TOOLS FOR TERMINAL PEOPLE',
    type: 'CONTENT',
    status: 'SHIPPED',
    blurb: 'Talk on building CLI-first developer tools that people keep using.',
    stack: ['Talk'],
    link: 'youtube.com/watch?v=xxxx',
    datedOn: '2025-11-01',
  }),
  makeQuest(PROFILE_ID, {
    id: 'gif-v2',
    title: 'GIFTRO v2.0',
    type: 'PROJECT',
    status: 'SHIPPED',
    blurb: 'Time-based animation engine, custom backgrounds, smaller GIFs.',
    stack: ['Release'],
    link: 'github.com/Niraj-Kamdar/giftro/releases',
    datedOn: '2026-07-01',
  }),
  // ── unpinned: counts for XP, does not take a slot on the sheet ──
  makeQuest(PROFILE_ID, {
    id: 'rustconf-notes',
    title: 'RUSTCONF FIELD NOTES',
    type: 'CONTENT',
    status: 'SHIPPED',
    blurb: 'Three days of talks, condensed into what actually changed my mind.',
    stack: ['Essay'],
    link: 'niraj.dev/rustconf-notes',
    datedOn: '2025-09-01',
    pinned: false,
  }),
  makeQuest(PROFILE_ID, {
    id: 'dotfiles',
    title: 'DOTFILES',
    type: 'PROJECT',
    status: 'SHIPPED',
    blurb: 'A terminal setup that survives a laptop migration.',
    stack: ['Zsh', 'Nix'],
    link: 'github.com/Niraj-Kamdar/dotfiles',
    datedOn: '2023-05-01',
    pinned: false,
  }),
]

export const fixtureProfile: Profile = {
  id: PROFILE_ID,
  handle: 'niraj',
  kind: 'USER',
  displayName: 'NIRAJ KAMDAR',
  title: 'BUILDER',
  bio: 'Building small sharp tools for people who live in a terminal.',
  seed: 7231,
  joinedOn: '2021-03-01',
  // No `icon`: the mark is resolved from the label by `commIcon`, so naming a
  // component here would just be a second source of truth waiting to go stale.
  comms: [
    { label: 'X', handle: '0xkniraj', tone: 'sky' },
    { label: 'TELEGRAM', handle: 'kniraj', tone: 'aqua' },
    { label: 'GITHUB', handle: 'Niraj-Kamdar', tone: 'lavender' },
    { label: 'SNS', handle: 'niraj.sol', tone: 'aqua' },
    { label: 'ENS', handle: 'niraj.eth', tone: 'sky' },
    { label: 'SITE', handle: 'niraj.dev', tone: 'banana' },
    { label: 'MAIL', handle: 'gm@niraj.dev', tone: 'lavender' },
    { label: 'INSTAGRAM', handle: 'niraj.exe', tone: 'pink' },
  ],
  bannerConfig: {
    ...getDefaultConfig(),
    introText: 'Hey there! I am',
    name: 'Niraj Kamdar',
    role: 'Software Engineer',
    background: { type: 'particle', color: '#9b5de5', width: 800, height: 200 },
  } as unknown as Record<string, unknown>,
  bannerUrl: null,
  ogUrl: null,
  ownerId: null,
  // Unminted, which is what `/preview` should show: minting is optional, so the
  // fixture that drives the design loop is the sheet most people will have.
  mint: null,
  rev: 1,
  createdAt: FIXED,
  updatedAt: FIXED,
}
