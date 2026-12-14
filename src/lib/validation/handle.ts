/**
 * Handle rules.
 *
 * The database stores handles case-sensitively and enforces only uniqueness, so
 * everything that makes `giftro.fun/<handle>` safe to route and hard to spoof is
 * decided here. `test/integration/schema.test.ts` pins that split deliberately.
 */

export const HANDLE_MIN_LENGTH = 4
export const HANDLE_MAX_LENGTH = 32

/**
 * Names that must never become a profile, because a profile there would shadow
 * a route or impersonate the product. Kept in code rather than in a table so it
 * can grow without a migration.
 */
export const RESERVED_HANDLES: ReadonlySet<string> = new Set([
  // Routes that exist, or that the roadmap already claims.
  'new', 'edit', 'api', 'preview', 'quest', 'quests', 'gif', 'sheet', 'media',
  'settings', 'login', 'logout', 'signup', 'signin', 'auth', 'me',
  'app', 'random', 'search', 'blogs', 'orgs', 'profiles', 'events', 'badge', 'claim', 'report',
  'leaderboard',
  // Discovery surfaces (F-043, F-046, F-049, F-050).
  'discover', 'digest', 'skills',
  // F-053 and F-068: the place and badge directories are real top-level pages.
  'places', 'badges',
  // /recover is the email magic-link landing (F-035).
  'recover',
  // /vouch is the VOTE and contest console (F-079 … F-087).
  'vouch',
  // /embed/<handle> is the iframe widget (F-017), a real top-level route.
  'embed',
  // The error pages are real routes too: /404 and /500 are served by
  // 404.astro and 500.astro, so a profile with either handle would never
  // render. Numeric handles are legal otherwise, which is exactly why this
  // needs saying.
  '404', '500',
  // Product, brand and infrastructure.
  'giftro', "org", 'www', 'admin', 'root', 'support', 'help', 'status', 'docs',
  // /offline is the service worker's shell (F-136); /share is the mobile share
  // target (F-137).
  'offline', 'share',
  // Growth surfaces: /go/<code> short links, /ref/<code> referral attribution,
  // /waitlist capture, /supporters and /changelog (F-103, F-105, F-109,
  // F-113, F-114). /status was already reserved above, and /discover already
  // hosts featured placement.
  'go', 'ref', 'waitlist', 'supporters', 'changelog',
  'blog', 'about', 'terms', 'privacy', 'security', 'legal', 'contact',
  'static', 'assets', 'public', '_astro', 'favicon', 'og', 'robots',
  'sitemap', 'cdn', 'img', 'images', 'methodology',
  // /partners is the public partner programme page (F-112).
  'partners',
])

export type HandleRejection =
  | 'TOO_SHORT'
  | 'TOO_LONG'
  | 'CHARSET'
  | 'EDGE_HYPHEN'
  | 'RESERVED'

export type HandleResult =
  | { ok: true; handle: string }
  | { ok: false; reason: HandleRejection }

/** One phrasing per rejection, shared by every place that shows one to a person. */
export const HANDLE_REJECTION_MESSAGES: Record<HandleRejection, string> = {
  TOO_SHORT: `At least ${HANDLE_MIN_LENGTH} characters.`,
  TOO_LONG: `At most ${HANDLE_MAX_LENGTH} characters.`,
  CHARSET: 'Letters, numbers and hyphens only.',
  EDGE_HYPHEN: "Can't start or end with a hyphen.",
  RESERVED: 'That one is reserved.',
}

/**
 * NFKC folds the easy lookalikes — fullwidth `ｎｉｒａｊ`, ligatures, styled
 * mathematical letters — down to plain ASCII. Anything NFKC does not fold is
 * then rejected outright by the charset check, which is what keeps Cyrillic
 * `а` out of `giftro.fun/niraj`.
 *
 * ASCII confusables ('rn' for 'm', '0' for 'o', 'l' for '1') are deliberately
 * NOT checked. Two reasons:
 *
 * - A skeleton comparison is not a pure handle rule. Whether `rniraj` is a
 *   spoof depends on whether `miraj` already exists, so it belongs in the
 *   availability lookup, not here.
 * - It is lossy in both directions. 'corner' and 'comer' share a skeleton, as
 *   do 'modern' and 'modem', and every 'o'/'0' pair -- refusing on that would
 *   turn legitimate names away.
 *
 * What protects a profile today is that a lookalike is a *different* URL: the
 * string is not the same handle, so a pasted `rniraj` never lands on `miraj`.
 * If this is ever revisited, make it a warning against existing handles
 * (never a refusal) and keep this function's signature.
 */
export function normalizeHandle(raw: string): string {
  return raw.normalize('NFKC').trim().toLowerCase()
}

export function validateHandle(raw: string): HandleResult {
  const handle = normalizeHandle(raw)

  if (handle.length < HANDLE_MIN_LENGTH) return { ok: false, reason: 'TOO_SHORT' }
  if (handle.length > HANDLE_MAX_LENGTH) return { ok: false, reason: 'TOO_LONG' }
  if (!/^[a-z0-9-]+$/.test(handle)) return { ok: false, reason: 'CHARSET' }
  if (handle.startsWith('-') || handle.endsWith('-')) {
    return { ok: false, reason: 'EDGE_HYPHEN' }
  }
  if (RESERVED_HANDLES.has(handle)) return { ok: false, reason: 'RESERVED' }

  return { ok: true, handle }
}
