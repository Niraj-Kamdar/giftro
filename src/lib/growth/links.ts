/**
 * F-105: short links.
 *
 * A short link is a redirect the owner of a profile controls:
 * `/go/<code>` → a profile or an https URL. The security property is that the
 * target is never taken from the request path -- the path names a row, and the
 * row's stored target is resolved here. There is no string interpolation of
 * user input into a Location header anywhere.
 *
 * Two layers validate the URL target: on write (create/update) and again on
 * read (the redirect), because a row can predate a rule. The allowlist is
 * https-only and refuses hosts that are not on the public internet -- an
 * "allowed https target" that pointed at 127.0.0.1 or a private range would
 * turn a public redirect into a probe of whatever network the Worker sits in.
 *
 * This module is pure where it can be (URL and code rules) and SQL where it
 * must be (ownership, click counting).
 */

import { isUniqueViolation } from '../db/profile'
import { normalizeHandle, validateHandle } from '../validation/handle'
import { isValidCode, normalizeCode, randomCode } from './codes'

/* ── Target validation ─────────────────────────────────────────────────── */

const MAX_TARGET_URL = 2048

/** A dotted-quad, or null when the host is not one. */
function ipv4Parts(host: string): number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!match) return null
  const parts = match.slice(1).map(Number)
  return parts.every((part) => part <= 255) ? parts : null
}

/**
 * Anything that is not a public unicast address: private, loopback,
 * link-local, CGNAT, documentation, multicast and reserved. The URL parser has
 * already normalised the odd spellings (2130706433, 0x7f.1) into a dotted quad,
 * so matching the normal form is enough.
 */
function isNonPublicIpv4(host: string): boolean {
  const parts = ipv4Parts(host)
  if (!parts) return false
  const [a, b] = parts
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && (b === 0 || b === 168)) return true
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return true
  if (a === 203 && b === 0) return true
  if (a >= 224) return true // multicast and reserved
  return false
}

function ipv6Groups(raw: string): number[] | null {
  const host = raw.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host.includes(':')) return null

  const halves = host.split('::')
  if (halves.length > 2) return null

  const parseHalf = (half: string): number[] | null => {
    if (!half) return []
    const groups: number[] = []
    for (const part of half.split(':')) {
      if (part.includes('.')) {
        const v4 = ipv4Parts(part)
        if (!v4) return null
        groups.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3])
        continue
      }
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null
      groups.push(parseInt(part, 16))
    }
    return groups
  }

  const head = parseHalf(halves[0])
  const tail = halves.length === 2 ? parseHalf(halves[1]) : []
  if (!head || !tail) return null
  if (halves.length === 1) return head.length === 8 ? head : null
  const fill = 8 - head.length - tail.length
  if (fill < 0) return null
  return [...head, ...new Array<number>(fill).fill(0), ...tail]
}

function isNonPublicIpv6(raw: string): boolean {
  const groups = ipv6Groups(raw)
  if (!groups) return false

  const allZero = groups.every((group) => group === 0)
  if (allZero) return true // ::
  if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) return true // ::1
  if ((groups[0] & 0xfe00) === 0xfc00) return true // fc00::/7 unique local
  if ((groups[0] & 0xffc0) === 0xfe80) return true // fe80::/10 link local
  if ((groups[0] & 0xff00) === 0xff00) return true // multicast

  // ::ffff:a.b.c.d (mapped) and the deprecated ::a.b.c.d (compatible).
  const mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff
  const compatible = groups.slice(0, 6).every((group) => group === 0)
  if (mapped || compatible) {
    const v4 = `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`
    return isNonPublicIpv4(v4)
  }

  return false
}

/** Suffixes that name a machine on somebody's network, never a public site. */
const NON_PUBLIC_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.home.arpa',
  '.lan',
  '.test',
  '.invalid',
  '.example',
] as const

/**
 * The one allowlist: an absolute https URL on a public host, with no
 * credentials embedded. Everything else -- http, javascript:, data:, a bare
 * host, an IP literal in a private range -- is false.
 *
 * It cannot resolve DNS, so a public hostname that *resolves* to a private
 * address is out of reach here; the redirect is also a client-side navigation,
 * not a server fetch, which is the larger reason that case is not an SSRF
 * against this Worker.
 */
export function isSafeTargetUrl(raw: string): boolean {
  if (raw.length > MAX_TARGET_URL) return false

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }

  if (url.protocol !== 'https:') return false
  if (url.username || url.password) return false

  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!host) return false

  if (host === 'localhost') return false
  if (NON_PUBLIC_SUFFIXES.some((suffix) => host.endsWith(suffix))) return false
  if (isNonPublicIpv4(host)) return false
  if (isNonPublicIpv6(host)) return false

  // A single-label host is an intranet name, not something on the internet.
  if (!host.includes('.') && !host.includes(':')) return false

  return true
}

export type ParsedTarget =
  | { kind: 'profile'; handle: string }
  | { kind: 'url'; url: string }

export type TargetParse =
  | { ok: true; target: ParsedTarget }
  | { ok: false; reason: string }

const SCHEME = /^[a-z][a-z0-9+.-]*:/i

/**
 * Reads the one `target` field of a link create/update.
 *
 * A string with a scheme is a URL and must pass the allowlist; anything else
 * is a handle (an optional leading `@` is stripped). The order matters:
 * `javascript:...` has a scheme, so it is refused as a URL rather than
 * quietly trimmed into a handle.
 */
export function parseShortTarget(raw: unknown): TargetParse {
  if (typeof raw !== 'string') return { ok: false, reason: 'EXPECTED_STRING' }
  const value = raw.trim()
  if (!value) return { ok: false, reason: 'REQUIRED' }

  if (SCHEME.test(value)) {
    if (!isSafeTargetUrl(value)) return { ok: false, reason: 'UNSAFE_URL' }
    return { ok: true, target: { kind: 'url', url: value } }
  }

  const handle = normalizeHandle(value.replace(/^@/, ''))
  const valid = validateHandle(handle)
  if (!valid.ok) return { ok: false, reason: valid.reason }
  return { ok: true, target: { kind: 'profile', handle } }
}

/* ── Rows ──────────────────────────────────────────────────────────────── */

export type ShortLink = {
  id: string
  code: string
  target: ParsedTarget
  clicks: number
  createdAt: string
}

type ShortLinkRow = {
  id: string
  code: string
  target_profile_id: string | null
  target_url: string | null
  target_handle: string | null
  clicks: number
  created_at: string
}

const SELECT_LINK = `
  SELECT l.id, l.code, l.target_profile_id, l.target_url,
         p.handle AS target_handle, l.clicks, l.created_at
    FROM short_link l
    LEFT JOIN profile p ON p.id = l.target_profile_id`

function toShortLink(row: ShortLinkRow): ShortLink {
  return {
    id: row.id,
    code: row.code,
    target:
      row.target_profile_id !== null
        ? { kind: 'profile', handle: row.target_handle ?? '' }
        : { kind: 'url', url: row.target_url ?? '' },
    clicks: row.clicks,
    createdAt: row.created_at,
  }
}

export async function listShortLinks(
  db: D1Database,
  profileId: string,
): Promise<ShortLink[]> {
  const { results } = await db
    .prepare(`${SELECT_LINK} WHERE l.profile_id = ? ORDER BY l.created_at DESC`)
    .bind(profileId)
    .all<ShortLinkRow>()
  return results.map(toShortLink)
}

export async function findShortLinkById(
  db: D1Database,
  id: string,
  profileId: string,
): Promise<ShortLink | null> {
  const row = await db
    .prepare(`${SELECT_LINK} WHERE l.id = ? AND l.profile_id = ?`)
    .bind(id, profileId)
    .first<ShortLinkRow>()
  return row ? toShortLink(row) : null
}

export type LinkWriteResult =
  | { ok: true; link: ShortLink }
  | {
      ok: false
      reason: 'INVALID_CODE' | 'CODE_TAKEN' | 'TARGET_NOT_FOUND' | 'NOT_FOUND'
    }

/** Resolves the target half of a write into the two columns it becomes. */
async function resolveTarget(
  db: D1Database,
  target: ParsedTarget,
): Promise<{ profileId: string | null; url: string | null } | null> {
  if (target.kind === 'url') {
    // Re-checked here even though the parser did: this is the write edge, and
    // a caller could hand this function a target it built itself.
    return isSafeTargetUrl(target.url) ? { profileId: null, url: target.url } : null
  }
  const row = await db
    .prepare('SELECT id FROM profile WHERE handle = ?')
    .bind(target.handle)
    .first<{ id: string }>()
  return row ? { profileId: row.id, url: null } : null
}

export async function createShortLink(
  db: D1Database,
  input: {
    profileId: string
    code?: string | null
    target: ParsedTarget
    now: string
  },
): Promise<LinkWriteResult> {
  const resolved = await resolveTarget(db, input.target)
  if (!resolved) return { ok: false, reason: 'TARGET_NOT_FOUND' }

  let code = input.code ? normalizeCode(input.code) : ''
  if (code && !isValidCode(code)) return { ok: false, reason: 'INVALID_CODE' }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (!code) code = randomCode(8)
    const id = crypto.randomUUID()
    try {
      await db
        .prepare(
          `INSERT INTO short_link (id, profile_id, code, target_profile_id, target_url, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, input.profileId, code, resolved.profileId, resolved.url, input.now, input.now)
        .run()
      const link = await findShortLinkById(db, id, input.profileId)
      return link ? { ok: true, link } : { ok: false, reason: 'NOT_FOUND' }
    } catch (error) {
      if (!isUniqueViolation(error)) throw error
      // A code the owner chose is their mistake to see; a generated one just
      // gets another try.
      if (input.code) return { ok: false, reason: 'CODE_TAKEN' }
      code = ''
    }
  }
  return { ok: false, reason: 'CODE_TAKEN' }
}

export async function updateShortLink(
  db: D1Database,
  input: {
    id: string
    profileId: string
    code?: string | null
    target?: ParsedTarget
    now: string
  },
): Promise<LinkWriteResult> {
  const current = await findShortLinkById(db, input.id, input.profileId)
  if (!current) return { ok: false, reason: 'NOT_FOUND' }

  const code = input.code ? normalizeCode(input.code) : current.code
  if (!isValidCode(code)) return { ok: false, reason: 'INVALID_CODE' }

  const target = input.target ?? current.target
  const resolved = await resolveTarget(db, target)
  if (!resolved) return { ok: false, reason: 'TARGET_NOT_FOUND' }

  try {
    await db
      .prepare(
        `UPDATE short_link
            SET code = ?, target_profile_id = ?, target_url = ?, updated_at = ?
          WHERE id = ? AND profile_id = ?`,
      )
      .bind(code, resolved.profileId, resolved.url, input.now, input.id, input.profileId)
      .run()
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'CODE_TAKEN' }
    throw error
  }

  const link = await findShortLinkById(db, input.id, input.profileId)
  return link ? { ok: true, link } : { ok: false, reason: 'NOT_FOUND' }
}

export async function deleteShortLink(
  db: D1Database,
  id: string,
  profileId: string,
): Promise<boolean> {
  const row = await db
    .prepare('DELETE FROM short_link WHERE id = ? AND profile_id = ? RETURNING id')
    .bind(id, profileId)
    .first<{ id: string }>()
  return row !== null
}

/**
 * Counts one visit and returns where it should go, or null for an unknown
 * code. The counter and the target read are one statement, so a visit cannot
 * be counted for a link that no longer exists.
 */
export async function clickShortLink(
  db: D1Database,
  rawCode: string,
): Promise<{ location: string } | null> {
  const code = normalizeCode(rawCode)
  if (!isValidCode(code)) return null

  const row = await db
    .prepare(
      `UPDATE short_link SET clicks = clicks + 1
        WHERE code = ?
        RETURNING target_profile_id, target_url`,
    )
    .bind(code)
    .first<{ target_profile_id: string | null; target_url: string | null }>()
  if (!row) return null

  if (row.target_profile_id !== null) {
    const profile = await db
      .prepare('SELECT handle FROM profile WHERE id = ?')
      .bind(row.target_profile_id)
      .first<{ handle: string }>()
    return profile ? { location: `/${profile.handle}` } : null
  }

  // Re-validated on the way out: a stored URL is only as good as the rule that
  // was running when it was written.
  if (row.target_url && isSafeTargetUrl(row.target_url)) {
    return { location: row.target_url }
  }
  return null
}
