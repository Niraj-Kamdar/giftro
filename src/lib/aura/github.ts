/**
 * GitHub linking without OAuth: the server half.
 *
 * There is no GitHub app, no callback and no stored token. The proof that an
 * account is yours is a short challenge token you put in your public bio:
 *
 *   giftro:ABCD2345
 *
 * The server generates the token, fetches api.github.com/users/:login itself,
 * and accepts the link only when the bio contains it. Nothing the browser
 * sends is trusted as data: the username is normalised and every stored field
 * comes from GitHub's response.
 *
 * This is the same shape as the onboarding import (`../onboarding/github.ts`),
 * which is why the username normaliser and the API base are shared with it.
 * The difference is what is kept: an import maps a profile, this keeps raw
 * signals for Aura to be derived from.
 *
 * Unauthenticated GitHub allows 60 requests an hour per IP, and a Worker
 * shares its egress with everything else on the deployment, so a rate-limit
 * answer is an expected outcome. It is reported with the reset hint GitHub
 * sends, distinctly from a 404 (the account does not exist) and from a network
 * failure (GitHub did not answer at all).
 */

import { GITHUB_API, normalizeGitHubUsername, type FetchLike } from '../onboarding/github'
import { isRecord } from '../validation/field'

export type { FetchLike }

/** What GitHub told us about a linked account, kept raw. */
export type GitHubSignals = {
  login: string
  /** ISO timestamp GitHub reports for the account, not our link date. */
  accountCreatedAt: string | null
  followers: number
  following: number
  publicRepos: number
  /**
   * Total stars across the first page of public repos, or `null` when that
   * second call failed. `null` is not zero: the score treats it as nothing,
   * but the UI can say the star read failed rather than claiming no stars.
   */
  stars: number | null
  /** Read only to check the challenge; not a trust signal of its own. */
  bio: string | null
}

export type GitHubFetchFailure = 'INVALID_USERNAME' | 'NOT_FOUND' | 'RATE_LIMITED' | 'UNAVAILABLE'

export type GitHubFetchResult =
  | { ok: true; signals: GitHubSignals }
  | { ok: false; reason: GitHubFetchFailure; retryAfterSeconds?: number }

const GITHUB_HEADERS = {
  accept: 'application/vnd.github+json',
  'user-agent': 'Giftro (https://giftro.fun)',
  'x-github-api-version': '2022-11-28',
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

/**
 * Stored signals are JSON written by us, but they cross a column boundary and
 * an old row can predate the current shape. Anything missing becomes a safe
 * default rather than `undefined` reaching the score.
 */
export function parseGitHubSignals(raw: unknown): GitHubSignals | null {
  if (!isRecord(raw)) return null
  if (typeof raw.login !== 'string' || raw.login.length === 0) return null

  return {
    login: raw.login,
    accountCreatedAt: typeof raw.accountCreatedAt === 'string' ? raw.accountCreatedAt : null,
    followers: count(raw.followers),
    following: count(raw.following),
    publicRepos: count(raw.publicRepos),
    stars:
      typeof raw.stars === 'number' && Number.isFinite(raw.stars)
        ? Math.max(0, Math.floor(raw.stars))
        : null,
    bio: typeof raw.bio === 'string' ? raw.bio : null,
  }
}

/** GitHub's reset is unix seconds; the caller wants seconds to wait. */
function rateLimitRetryAfter(response: Response): number | undefined {
  const reset = Number(response.headers.get('x-ratelimit-reset') ?? '')
  if (!Number.isFinite(reset) || reset <= 0) return undefined
  return Math.max(0, reset - Math.floor(Date.now() / 1000))
}

/**
 * One repos call, best effort. A failure here must not throw away a link the
 * user endpoint already proved: stars simply become unknown.
 */
async function fetchStars(login: string, fetchImpl: FetchLike): Promise<number | null> {
  try {
    const response = await fetchImpl(
      `${GITHUB_API}/users/${encodeURIComponent(login)}/repos?per_page=100&sort=updated`,
      { headers: GITHUB_HEADERS },
    )
    if (!response.ok) return null

    const body: unknown = await response.json()
    if (!Array.isArray(body)) return null

    return body.reduce<number>(
      (sum, repo) => sum + (isRecord(repo) ? count(repo.stargazers_count) : 0),
      0,
    )
  } catch {
    return null
  }
}

export async function fetchGitHubSignals(
  rawUsername: string,
  fetchImpl: FetchLike = fetch,
): Promise<GitHubFetchResult> {
  const username = normalizeGitHubUsername(rawUsername)
  if (!username) return { ok: false, reason: 'INVALID_USERNAME' }

  let response: Response
  try {
    response = await fetchImpl(`${GITHUB_API}/users/${encodeURIComponent(username)}`, {
      headers: GITHUB_HEADERS,
    })
  } catch {
    return { ok: false, reason: 'UNAVAILABLE' }
  }

  if (response.status === 404) return { ok: false, reason: 'NOT_FOUND' }

  if (response.status === 403 || response.status === 429) {
    const remaining = response.headers.get('x-ratelimit-remaining')
    if (response.status === 429 || remaining === '0') {
      return {
        ok: false,
        reason: 'RATE_LIMITED',
        retryAfterSeconds: rateLimitRetryAfter(response),
      }
    }
  }

  if (!response.ok) return { ok: false, reason: 'UNAVAILABLE' }

  let body: unknown
  try {
    body = await response.json()
  } catch {
    return { ok: false, reason: 'UNAVAILABLE' }
  }

  if (!isRecord(body) || typeof body.login !== 'string') {
    return { ok: false, reason: 'UNAVAILABLE' }
  }

  const login = body.login
  return {
    ok: true,
    signals: {
      login,
      accountCreatedAt: typeof body.created_at === 'string' ? body.created_at : null,
      followers: count(body.followers),
      following: count(body.following),
      publicRepos: count(body.public_repos),
      stars: await fetchStars(login, fetchImpl),
      bio: typeof body.bio === 'string' ? body.bio : null,
    },
  }
}

/* ── The bio challenge ─────────────────────────────────────────────────── */

export const CHALLENGE_PREFIX = 'giftro:'
export const CHALLENGE_LENGTH = 8

/**
 * Same alphabet rule as claim codes: no 0/O/1/I/L, because a token gets
 * copied out of a page and pasted into a bio by hand.
 */
export const CHALLENGE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

const CHALLENGE = new RegExp(`^[${CHALLENGE_ALPHABET}]{${CHALLENGE_LENGTH}}$`)

export function isChallengeToken(value: unknown): value is string {
  return typeof value === 'string' && CHALLENGE.test(value)
}

export function newChallengeToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CHALLENGE_LENGTH))
  return Array.from(bytes, (byte) => CHALLENGE_ALPHABET[byte % CHALLENGE_ALPHABET.length]).join('')
}

/** The exact string a person puts in their bio. */
export function challengePhrase(token: string): string {
  return `${CHALLENGE_PREFIX}${token}`
}

/**
 * Case-insensitive substring match: GitHub bios are free text, people paste
 * with different casing, and the token itself is the only secret part.
 */
export function bioContainsChallenge(bio: string | null | undefined, token: string): boolean {
  if (!bio || !isChallengeToken(token)) return false
  return bio.toLowerCase().includes(challengePhrase(token).toLowerCase())
}

/** Reads the pending token back out of an unverified row's signals. */
export function challengeFromSignals(signals: unknown): string | null {
  if (!isRecord(signals)) return null
  return isChallengeToken(signals.challenge) ? signals.challenge : null
}
