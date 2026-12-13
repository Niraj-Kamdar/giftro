/**
 * Feature flags (F-123): a cached, typed read of the `feature_flag` table with
 * an environment override on top.
 *
 * The policy is **default off**:
 *
 *   - A flag that is not registered here is not a flag. A database row alone
 *     can never turn something on, because the caller can only ask for a name
 *     in `FEATURE_FLAGS`.
 *   - A registered flag with no row is off. So is a row whose value is not
 *     exactly 1, and so is every flag when the table cannot be read at all.
 *   - The `FEATURE_FLAGS` environment variable overrides the table, in both
 *     directions, so an operator can turn something on (or kill it) without a
 *     database write.
 *
 * Fail-closed is the opposite of the rate limiters here, on purpose: a limiter
 * that fails open only lets traffic through, while a flag that fails open
 * would ship an unfinished feature to everybody during a database incident.
 *
 * The table is read whole and cached per Worker isolate for
 * `FLAG_CACHE_TTL_MS`. Flags change on the order of deploys, not requests, so
 * the TTL is the only staleness bound and it is short enough to flip a flag in
 * a minute. `resetFlagCache()` exists for tests and for an admin write that
 * wants the next read to see itself.
 */

export const FEATURE_FLAGS = ['api-v1', 'sandbox', 'webhooks'] as const

export type FeatureFlag = (typeof FEATURE_FLAGS)[number]

export function isFeatureFlag(value: string): value is FeatureFlag {
  return (FEATURE_FLAGS as readonly string[]).includes(value)
}

/** What a flag means when nothing says otherwise. Never change this to true. */
export const FLAG_DEFAULT = false

/** How long one isolate trusts its last read of the table. */
export const FLAG_CACHE_TTL_MS = 30_000

/** The slice of `env` flags read. Structural so this module needs no Worker types. */
export type FlagEnv = { FEATURE_FLAGS?: string }

export type FlagSource = 'default' | 'env' | 'db'

export type FlagValue = {
  enabled: boolean
  /** Where the answer came from, for docs and a future admin screen. */
  source: FlagSource
}

/**
 * Parses the `FEATURE_FLAGS` override, e.g. `"sandbox, webhooks=false"`.
 *
 * Tokens are comma- or whitespace-separated:
 *   - `name` or `name=true|on|1|yes` turns the flag on
 *   - `name=false|off|0|no` turns it off
 *   - `-name` turns it off
 *
 * Names are lowercased and trimmed. A token with an unknown name or an
 * unreadable value is ignored rather than guessed at -- a typo must not turn
 * anything on. Later tokens win over earlier ones.
 */
export function parseFlagOverrides(raw: string | null | undefined): Map<string, boolean> {
  const overrides = new Map<string, boolean>()
  if (!raw) return overrides

  for (const token of raw.replace(/\s*=\s*/g, '=').split(/[,\s]+/)) {
    const trimmed = token.trim()
    if (!trimmed) continue

    const negated = trimmed.startsWith('-')
    const body = negated ? trimmed.slice(1) : trimmed
    const [rawName, rawValue] = body.split('=')
    const name = rawName.trim().toLowerCase()
    if (!name) continue

    if (negated) {
      overrides.set(name, false)
      continue
    }

    if (rawValue === undefined) {
      overrides.set(name, true)
      continue
    }

    const value = rawValue.trim().toLowerCase()
    if (['true', 'on', '1', 'yes'].includes(value)) overrides.set(name, true)
    else if (['false', 'off', '0', 'no'].includes(value)) overrides.set(name, false)
    // Anything else is ignored.
  }

  return overrides
}

type FlagCache = { values: Map<string, boolean>; readAt: number }

let cache: FlagCache | null = null

/** Drops the isolate's cached table read. Tests call this between cases. */
export function resetFlagCache(): void {
  cache = null
}

/** Registered names only; a row for an unknown name is data, not a gate. */
async function readFlagRows(db: D1Database): Promise<Map<string, boolean>> {
  const { results } = await db
    .prepare('SELECT name, enabled FROM feature_flag')
    .all<{ name: string; enabled: number }>()

  const values = new Map<string, boolean>()
  for (const row of results) {
    if (isFeatureFlag(row.name)) values.set(row.name, row.enabled === 1)
  }
  return values
}

export type FlagReadOptions = {
  /** Injectable clock, for tests of the cache window. */
  now?: number
  /** Override the cache TTL, for tests. */
  ttlMs?: number
}

/**
 * One flag plus where its value came from. The env override is checked first
 * and never cached (it cannot change while the isolate is alive); the table is
 * read at most once per TTL.
 */
export async function getFlagValue(
  db: D1Database,
  name: FeatureFlag,
  env: FlagEnv = {},
  options: FlagReadOptions = {},
): Promise<FlagValue> {
  const overrides = parseFlagOverrides(env.FEATURE_FLAGS)
  const override = overrides.get(name)
  if (override !== undefined) return { enabled: override, source: 'env' }

  const now = options.now ?? Date.now()
  const ttl = options.ttlMs ?? FLAG_CACHE_TTL_MS

  if (!cache || now - cache.readAt >= ttl) {
    try {
      cache = { values: await readFlagRows(db), readAt: now }
    } catch {
      // Fail closed, and do not cache the failure: the next request retries.
      console.warn('[flags] could not read feature_flag; every flag is off')
      return { enabled: FLAG_DEFAULT, source: 'default' }
    }
  }

  const stored = cache.values.get(name)
  return stored === undefined
    ? { enabled: FLAG_DEFAULT, source: 'default' }
    : { enabled: stored, source: 'db' }
}

/** The boolean most callers want. */
export async function getFlag(
  db: D1Database,
  name: FeatureFlag,
  env: FlagEnv = {},
  options: FlagReadOptions = {},
): Promise<boolean> {
  return (await getFlagValue(db, name, env, options)).enabled
}

/** Every registered flag at once, for an admin screen or a diagnostics log. */
export async function getFlags(
  db: D1Database,
  env: FlagEnv = {},
  options: FlagReadOptions = {},
): Promise<Record<FeatureFlag, boolean>> {
  const flags: Partial<Record<FeatureFlag, boolean>> = {}
  // Sequential on purpose: the first read fills the cache, so this is one
  // query for the table however many flags are registered.
  for (const name of FEATURE_FLAGS) flags[name] = await getFlag(db, name, env, options)
  return flags as Record<FeatureFlag, boolean>
}
