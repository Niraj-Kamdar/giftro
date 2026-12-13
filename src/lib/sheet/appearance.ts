// Sheet appearance: theme, accent, layout, type scale and the avatar URL.
//
// Stored as opaque JSON in `profile.appearance`, for the same reason
// `banner_config` is: the shape is display-only and belongs to the sheet, so
// the request parser checks only that it is an object under a size cap. The
// consequence is that nothing reading it may assume a shape. Every field is
// merged over the defaults and checked against a fixed set here, so a
// hand-written or half-migrated row renders the default sheet rather than
// breaking the page.
//
// Pure functions and plain data only. No React, no D1: the sheet components
// take the resolved `Appearance` as props, which is what makes them testable.

/* ── Themes ─────────────────────────────────────────────────────────────── */

export type AccentKey = 'aqua' | 'sky' | 'lavender' | 'pink' | 'banana' | 'steel'

export type SheetTheme = {
  id: string
  label: string
  /** One line for the editor's picker. */
  blurb: string
  /**
   * F-107: a paid skin. Owning it is a `theme_ownership` row, never a trust or
   * Aura signal; a premium theme without an OWNED row is refused by the schema
   * trigger as well as hidden by the picker. Present on every entry (false
   * included) so a reader never has to tell "absent" from "not premium".
   */
  premium: boolean
  /** Integer cents, present exactly on the premium entries. */
  priceCents?: number
  /** The page behind the panels. */
  backdrop: string
  /** Ambient radial at the top of the page. */
  glow: string
  /** Grid line colour. */
  grid: string
  /**
   * What each accent name paints with. The names are the sheet's, not the
   * theme's: a theme recolours them, it does not add or remove any.
   */
  accents: Record<AccentKey, string>
}

const BRAND: Record<AccentKey, string> = {
  aqua: '#00f5d4',
  sky: '#00bbf9',
  lavender: '#9b5de5',
  pink: '#f15bb5',
  banana: '#fee440',
  steel: '#8ea0c0',
}

/**
 * Five skins, not a colour picker. Each one remaps the whole accent vocabulary
 * rather than just the background, because a "violet theme" that still paints
 * every panel aqua is a darker background, not a theme.
 *
 * Every accent here is used as text or as a tint on the sheet's near-black
 * surfaces, so they are all light values.
 */
export const SHEET_THEMES = [
  {
    id: 'terminal',
    label: 'TERMINAL',
    blurb: 'the default console',
    premium: false,
    backdrop: '#04040a',
    glow: 'rgba(255,255,255,0.055)',
    grid: 'rgba(255,255,255,0.032)',
    accents: BRAND,
  },
  {
    id: 'violet',
    label: 'VIOLET',
    blurb: 'lavender-led',
    premium: false,
    backdrop: '#07030d',
    glow: 'rgba(155,93,229,0.16)',
    grid: 'rgba(190,160,255,0.05)',
    accents: {
      aqua: '#b388ff',
      sky: '#7aa2ff',
      lavender: '#f0a6ff',
      pink: '#ff8ad8',
      banana: '#ffd166',
      steel: '#a99bc4',
    },
  },
  {
    id: 'ember',
    label: 'EMBER',
    blurb: 'warm signal',
    premium: false,
    backdrop: '#0b0403',
    glow: 'rgba(255,122,69,0.14)',
    grid: 'rgba(255,170,140,0.045)',
    accents: {
      aqua: '#ff8a5c',
      sky: '#ffb347',
      lavender: '#ff5c8a',
      pink: '#ff7a45',
      banana: '#ffe066',
      steel: '#c4a49b',
    },
  },
  {
    id: 'solar',
    label: 'SOLAR',
    blurb: 'high-visibility amber',
    premium: true,
    priceCents: 300,
    backdrop: '#080601',
    glow: 'rgba(254,228,64,0.12)',
    grid: 'rgba(255,235,150,0.04)',
    accents: {
      aqua: '#fee440',
      sky: '#ffb347',
      lavender: '#f7a072',
      pink: '#f15bb5',
      banana: '#fff3a3',
      steel: '#c4b98e',
    },
  },
  {
    id: 'mono',
    label: 'MONO',
    blurb: 'no hue at all',
    premium: true,
    priceCents: 300,
    backdrop: '#050506',
    glow: 'rgba(255,255,255,0.07)',
    grid: 'rgba(255,255,255,0.04)',
    accents: {
      aqua: '#e6e8ee',
      sky: '#b8c0cc',
      lavender: '#d0d3da',
      pink: '#9aa3b2',
      banana: '#f2f4f8',
      steel: '#8b909b',
    },
  },
] as const satisfies readonly SheetTheme[]

export type ThemeId = (typeof SHEET_THEMES)[number]['id']

export const THEME_IDS: readonly ThemeId[] = SHEET_THEMES.map((theme) => theme.id)

/**
 * F-107: the paid subset. The ids are also spelled out in the 0026 trigger
 * because SQL cannot import this file; a test asserts the two agree.
 */
export const PREMIUM_THEME_IDS: readonly ThemeId[] = SHEET_THEMES.filter(
  (theme) => theme.premium,
).map((theme) => theme.id)

/** A stored theme that no longer exists reads as the default, not as a crash. */
export function sheetTheme(id: ThemeId): SheetTheme {
  return SHEET_THEMES.find((theme) => theme.id === id) ?? SHEET_THEMES[0]
}

export function isPremiumTheme(id: string): boolean {
  return SHEET_THEMES.some((theme) => theme.id === id && theme.premium)
}

/** Integer cents for a premium theme, null for a free or unknown one. */
export function themePriceCents(id: string): number | null {
  const theme = SHEET_THEMES.find((entry) => entry.id === id)
  if (!theme || !theme.premium) return null
  return 'priceCents' in theme ? theme.priceCents : null
}

/* ── Layout and type ────────────────────────────────────────────────────── */

export const LAYOUTS = ['standard', 'compact', 'showcase'] as const
export type LayoutId = (typeof LAYOUTS)[number]

export const TYPE_SCALES = ['compact', 'normal', 'large'] as const
export type TypeScale = (typeof TYPE_SCALES)[number]

/** The panels the sheet can compose, by id. */
export type SheetPanel =
  | 'identity'
  | 'banner'
  | 'progression'
  | 'aura'
  | 'quests'
  | 'sections'
  | 'badges'
  | 'share'

/**
 * What each layout shows, and in what order. Every entry lists every panel
 * exactly once: a layout is a re-arrangement, never a subset, so no variant can
 * hide a quest log or a badge wall that the standard one shows.
 */
export const PANEL_ORDER: Record<LayoutId, readonly SheetPanel[]> = {
  standard: ['identity', 'banner', 'progression', 'aura', 'quests', 'sections', 'badges', 'share'],
  // Denser read: the numbers sit directly under the identity, and the banner
  // (the tallest panel) moves below them.
  compact: ['identity', 'progression', 'aura', 'banner', 'quests', 'sections', 'badges', 'share'],
  // The work first: what you built and what you were issued, before the maths.
  showcase: ['identity', 'banner', 'quests', 'sections', 'badges', 'progression', 'aura', 'share'],
}

export function panelOrder(layout: LayoutId): readonly SheetPanel[] {
  return PANEL_ORDER[layout] ?? PANEL_ORDER.standard
}

/* ── The stored shape ──────────────────────────────────────────────────── */

export type Appearance = {
  theme: ThemeId
  /** `#rrggbb`, or null to use whatever the theme picked. */
  accent: string | null
  layout: LayoutId
  typography: TypeScale
  /** `/media/...` or an absolute http(s) URL. Null means the seeded glyph. */
  avatarUrl: string | null
}

export const DEFAULT_APPEARANCE: Appearance = {
  theme: 'terminal',
  accent: null,
  layout: 'standard',
  typography: 'normal',
  avatarUrl: null,
}

const HEX = /^#[0-9a-f]{6}$/i
/** A URL the sheet can put in an `<img src>`: our own media, or http(s). */
const AVATAR_URL = /^(?:https?:\/\/[^\s]+|\/media\/[A-Za-z0-9/_.-]+)$/
const MAX_AVATAR_URL = 512

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback
}

/** Produces a usable appearance from whatever happens to be in the column. */
export function resolveAppearance(stored: unknown): Appearance {
  const source = record(stored)

  const accent = source.accent
  const avatarUrl = source.avatarUrl

  return {
    theme: oneOf(source.theme, THEME_IDS, DEFAULT_APPEARANCE.theme),
    accent: typeof accent === 'string' && HEX.test(accent) ? accent.toLowerCase() : null,
    layout: oneOf(source.layout, LAYOUTS, DEFAULT_APPEARANCE.layout),
    typography: oneOf(source.typography, TYPE_SCALES, DEFAULT_APPEARANCE.typography),
    // Length before the regex: a megabyte of "a" is not worth matching against.
    avatarUrl:
      typeof avatarUrl === 'string' &&
      avatarUrl.length <= MAX_AVATAR_URL &&
      AVATAR_URL.test(avatarUrl)
        ? avatarUrl
        : null,
  }
}

/**
 * The column value for a draft: only what differs from the defaults, or null
 * when nothing does. Storing `{}` would be the same sheet as NULL, and NULL is
 * what every row had before this existed.
 */
export function appearanceForSave(appearance: Appearance): Record<string, unknown> | null {
  const resolved = resolveAppearance(appearance)
  const fields: Record<string, unknown> = {}

  if (resolved.theme !== DEFAULT_APPEARANCE.theme) fields.theme = resolved.theme
  if (resolved.accent !== null) fields.accent = resolved.accent
  if (resolved.layout !== DEFAULT_APPEARANCE.layout) fields.layout = resolved.layout
  if (resolved.typography !== DEFAULT_APPEARANCE.typography) {
    fields.typography = resolved.typography
  }
  if (resolved.avatarUrl !== null) fields.avatarUrl = resolved.avatarUrl

  return Object.keys(fields).length > 0 ? fields : null
}

/* ── CSS ────────────────────────────────────────────────────────────────── */

/** The type scale is a zoom on the sheet grid: one knob, every size follows. */
const TYPE_ZOOM: Record<TypeScale, string> = {
  compact: '0.92',
  normal: '1',
  large: '1.1',
}

export type AppearanceVars = Record<`--${string}`, string>

/**
 * The custom properties the Shell wrapper sets. `ACCENT` in the sheet's UI
 * reads these with the brand value as its fallback, so every surface outside a
 * themed sheet is unchanged.
 */
export function appearanceVars(appearance: Appearance): AppearanceVars {
  const theme = sheetTheme(appearance.theme)
  const accent =
    (appearance.accent && HEX.test(appearance.accent) ? appearance.accent : null) ??
    theme.accents.aqua

  return {
    '--sheet-backdrop': theme.backdrop,
    '--sheet-glow': theme.glow,
    '--sheet-grid': theme.grid,
    '--sheet-accent': accent,
    '--sheet-zoom': TYPE_ZOOM[appearance.typography] ?? TYPE_ZOOM.normal,
    // The same tokens Tailwind's utilities read, so a theme recolours both the
    // inline ACCENT styles and every `text-aqua-500`-style class inside the
    // sheet. `steel` has no Tailwind scale of its own.
    '--color-aqua-500': accent,
    '--color-sky-500': theme.accents.sky,
    '--color-lavender-500': theme.accents.lavender,
    '--color-pink-500': theme.accents.pink,
    '--color-banana-500': theme.accents.banana,
    '--accent-steel': theme.accents.steel,
  }
}
