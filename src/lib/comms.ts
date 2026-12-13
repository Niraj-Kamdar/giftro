// Every comm, in one table: its label, its logo, its colour and how its handle
// becomes a URL. This is the file to open when a network is added, renamed or
// looks wrong — nothing about a comm lives anywhere else.
//
// It used to live in three: `COMM_PRESETS` in sheet/view.ts named an icon by
// string, `COMM_PREFIX` beside it held the URL rule, and `BRAND_PATHS` in
// brand.ts held the geometry under that string key. Nothing tied the three
// together, so a mark could go missing and only show up on the rendered page.
// Here the mark is a value in the row, so a missing one is a type error.
//
// Marks are drawn twice — as SVG by `components/icons.tsx`, and as Path2D on
// the banner canvas that becomes a GIF — which is why the geometry is data and
// not JSX. A canvas cannot render a React element.

import {
  siEthereum,
  siFacebook,
  siGithub,
  siInstagram,
  siSolana,
  siTelegram,
  siTiktok,
  siX,
  siYoutube,
} from 'simple-icons'

/** Both renderers assume a 24-unit grid; every path below is authored on one. */
export const MARK_VIEWBOX = 24

/** Stroke width for outline marks, on the same 24-unit grid. Lucide's weight. */
export const MARK_STROKE = 1.75

export type Mark = {
  /** Stable key for `Icon name="…"` and for rows that stored an icon name. */
  name: string
  /**
   * Brand logos are filled, because that is how they are drawn and because an
   * outline of a logo turns to mush at the 14px the comms rail renders it at —
   * which is what was wrong with the hand-traced GitHub. Generic icons are
   * stroked, matching the lucide icons they sit beside.
   */
  mode: 'fill' | 'stroke'
  paths: readonly string[]
}

const brand = (name: string, icon: { path: string }): Mark => ({
  name,
  mode: 'fill',
  paths: [icon.path],
})

const outline = (name: string, ...paths: string[]): Mark => ({ name, mode: 'stroke', paths })

/**
 * Official brand geometry from the `simple-icons` package, so a logo is never a
 * hand-drawn approximation of itself and updates with the package. The two
 * exceptions are below.
 */
export const MARKS = {
  XMark: brand('XMark', siX),
  TelegramMark: brand('TelegramMark', siTelegram),
  GithubMark: brand('GithubMark', siGithub),
  SolMark: brand('SolMark', siSolana),
  EthMark: brand('EthMark', siEthereum),
  YoutubeMark: brand('YoutubeMark', siYoutube),
  InstagramMark: brand('InstagramMark', siInstagram),
  TiktokMark: brand('TiktokMark', siTiktok),
  FacebookMark: brand('FacebookMark', siFacebook),

  /**
   * Hand-drawn, because simple-icons removed LinkedIn after a takedown request
   * and there is no packaged source to track. The bare `in` wordmark rather
   * than the enclosing square, so it reads as a glyph beside the others.
   */
  LinkedinMark: {
    name: 'LinkedinMark',
    mode: 'fill',
    paths: [
      'M2 9h4v13H2z',
      'M4 2a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z',
      'M9 9h4v1.8a4.4 4.4 0 0 1 3.85-2.05C20.1 8.75 22 10.8 22 14.6V22h-4v-6.7c0-1.7-.6-2.85-2.1-2.85-1.15 0-1.8.8-2.1 1.55-.1.3-.13.7-.13 1.1V22H9z',
    ],
  } satisfies Mark,

  // Not logos. SITE and MAIL are categories, so they take a lucide icon and
  // keep lucide's outline weight.
  Globe: outline(
    'Globe',
    'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z',
    'M2 12h20',
    'M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z',
  ),
  Mail: outline(
    'Mail',
    'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
    'm22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7',
  ),
} as const satisfies Record<string, Mark>

export type CommSpec = {
  /** Stored and displayed verbatim. Uppercase, because the sheet renders it so. */
  label: string
  mark: Mark
  /** An `AccentName`, kept loose here so this module stays free of the palette. */
  tone: string
  placeholder: string
  /**
   * What a bare handle is appended to. `null` means the handle is not a web
   * address at all — an SNS or ENS name resolves on-chain and has no canonical
   * page, so inventing a resolver URL would be a guess pointed at a third party.
   */
  prefix: string | null
  /** Older or alternate labels that resolve to this row. */
  aliases?: readonly string[]
}

/**
 * The comms the edit form offers, in the order it offers them.
 *
 * Ordered by how much each one carries in crypto: X and Telegram are where the
 * conversation happens, GitHub is the proof for builders, and a wallet name is
 * an identity rather than a profile page. The web2 socials trail because a
 * sheet linking to them is the exception, not the rule.
 *
 * Adding a row here adds it to the identity form, the banner and the comms
 * rail at once. Keep the count within `MAX_COMMS` or the form will offer a row
 * that cannot be saved — there is a test for it.
 */
export const COMMS: readonly CommSpec[] = [
  { label: 'X', mark: MARKS.XMark, tone: 'sky', placeholder: 'your-handle', prefix: 'https://x.com/', aliases: ['TWITTER'] },
  { label: 'TELEGRAM', mark: MARKS.TelegramMark, tone: 'aqua', placeholder: 'your-handle', prefix: 'https://t.me/' },
  { label: 'GITHUB', mark: MARKS.GithubMark, tone: 'lavender', placeholder: 'your-username', prefix: 'https://github.com/' },
  { label: 'SNS', mark: MARKS.SolMark, tone: 'aqua', placeholder: 'you.sol', prefix: null },
  { label: 'ENS', mark: MARKS.EthMark, tone: 'sky', placeholder: 'you.eth', prefix: null },
  { label: 'SITE', mark: MARKS.Globe, tone: 'banana', placeholder: 'you.dev', prefix: null },
  { label: 'MAIL', mark: MARKS.Mail, tone: 'lavender', placeholder: 'gm@you.dev', prefix: 'mailto:', aliases: ['EMAIL'] },
  { label: 'YOUTUBE', mark: MARKS.YoutubeMark, tone: 'pink', placeholder: 'your-channel', prefix: 'https://youtube.com/@' },
  { label: 'LINKEDIN', mark: MARKS.LinkedinMark, tone: 'sky', placeholder: 'your-name', prefix: 'https://linkedin.com/in/' },
  { label: 'INSTAGRAM', mark: MARKS.InstagramMark, tone: 'pink', placeholder: 'your-handle', prefix: 'https://instagram.com/' },
  { label: 'TIKTOK', mark: MARKS.TiktokMark, tone: 'pink', placeholder: 'your-handle', prefix: 'https://tiktok.com/@' },
  { label: 'FACEBOOK', mark: MARKS.FacebookMark, tone: 'sky', placeholder: 'your-name', prefix: 'https://facebook.com/' },
]

const BY_LABEL = new Map<string, CommSpec>()
for (const spec of COMMS) {
  BY_LABEL.set(spec.label, spec)
  for (const alias of spec.aliases ?? []) BY_LABEL.set(alias, spec)
}

/** Case-insensitive, alias-aware. `undefined` for a label the user invented. */
export function commSpec(label: string): CommSpec | undefined {
  return BY_LABEL.get(label.trim().toUpperCase())
}

/**
 * The mark to draw for a comm, resolved from its label rather than the `icon`
 * string on the row.
 *
 * Rows written before this carry a component name in the database — `Github`,
 * `Twitter`, `Send` — which quietly broke the moment those components were
 * renamed. A label is a stable key and the column is display-only, so the label
 * wins and the stored `icon` is only a fallback for labels we don't know.
 */
export function commMark(comm: { label: string; icon?: string }): Mark {
  const spec = commSpec(comm.label)
  if (spec) return spec.mark

  const stored = comm.icon ? MARKS[comm.icon as keyof typeof MARKS] : undefined
  return stored ?? MARKS.Globe
}

/* ── Writing a comm ─────────────────────────────────────────────────────── */

/** A refused field, in the same `{ field, reason }` shape the API speaks. */
export type CommProblem = { field: 'label' | 'handle'; reason: string }

export type CommWrite =
  | { ok: true; value: { label: string; handle: string } }
  | { ok: false; problem: CommProblem }

/** GitHub's own rule: alphanumeric, single hyphens inside, at most 39. */
const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/

/** X caps a handle at 15 and allows letters, digits and underscore. */
const X_LOGIN = /^[A-Za-z0-9_]{1,15}$/

/** Telegram: 5–32, letters, digits and underscore. */
const TELEGRAM_LOGIN = /^[A-Za-z0-9_]{5,32}$/

/**
 * A site is a URL, or something a browser can be handed as one: a hostname
 * with a dot, an optional port, path and query. A bare word is not a site
 * (`commHref` already renders it as text), and a non-http scheme is refused.
 */
function isSiteAddress(value: string): boolean {
  if (/\s/.test(value)) return false

  if (/^https?:\/\//i.test(value)) {
    try {
      return new URL(value).hostname.length > 0
    } catch {
      return false
    }
  }

  // `javascript:` and friends are caught before the bare-host rule, which
  // would otherwise read `javascript:alert` as a host and a port-ish tail.
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return false

  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?::\d{1,5})?(?:[/?#][^\s]*)?$/i.test(
    value,
  )
}

/** Platforms write their handle with an @; the sheet stores it without. */
function bareHandle(handle: string): string {
  return handle.trim().replace(/^@/, '').replace(/\/+$/, '')
}

/**
 * Canonical label plus a checked handle for one comm, on the way into the
 * database.
 *
 * A known label is normalised to its row's spelling (`twitter` and `TWITTER`
 * both become `X`, `EMAIL` becomes `MAIL`) and its handle is checked against
 * the platform's own rule. An unknown label is the user's own: it is trimmed
 * and its handle is left alone, because inventing a rule for a network we do
 * not know would refuse things that used to save.
 *
 * The rules are the conservative half of each platform's — charset, length
 * and whether a site is a URL at all — not "does this account exist", which
 * would need the network.
 */
export function normalizeComm(comm: { label: string; handle: string }): CommWrite {
  const spec = commSpec(comm.label)
  const label = spec?.label ?? comm.label.trim()
  const raw = comm.handle.trim()

  switch (label) {
    case 'GITHUB': {
      const handle = bareHandle(raw)
      if (!GITHUB_LOGIN.test(handle)) {
        return { ok: false, problem: { field: 'handle', reason: 'INVALID_GITHUB_HANDLE' } }
      }
      return { ok: true, value: { label, handle } }
    }

    case 'X': {
      const handle = bareHandle(raw)
      if (!X_LOGIN.test(handle)) {
        return { ok: false, problem: { field: 'handle', reason: 'INVALID_X_HANDLE' } }
      }
      return { ok: true, value: { label, handle } }
    }

    case 'TELEGRAM': {
      const handle = bareHandle(raw)
      if (!TELEGRAM_LOGIN.test(handle)) {
        return { ok: false, problem: { field: 'handle', reason: 'INVALID_TELEGRAM_HANDLE' } }
      }
      return { ok: true, value: { label, handle } }
    }

    case 'SITE': {
      if (!isSiteAddress(raw)) {
        return { ok: false, problem: { field: 'handle', reason: 'INVALID_URL' } }
      }
      return { ok: true, value: { label, handle: raw } }
    }

    // On-chain names are case-insensitive and written lowercase.
    case 'SNS':
    case 'ENS':
      return { ok: true, value: { label, handle: bareHandle(raw).toLowerCase() } }

    default:
      return { ok: true, value: { label, handle: raw } }
  }
}

/** `null` means "render as text, not a link" — see `CommSpec.prefix`. */
export function commHref(comm: { label: string; handle: string }): string | null {
  const handle = comm.handle.trim()
  if (!handle) return null

  // Someone pasted a full URL into the handle field; respect it.
  if (/^https?:\/\//i.test(handle)) return handle

  const prefix = commSpec(comm.label)?.prefix
  if (prefix) return `${prefix}${handle.replace(/^@/, '')}`

  // A bare domain is addressable on its own — `niraj.dev` under a SITE label.
  // A bare word (`niraj.sol` aside) is not, so it stays text.
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(handle) && !/\.(sol|eth)$/i.test(handle)) {
    return `https://${handle}`
  }

  return null
}
