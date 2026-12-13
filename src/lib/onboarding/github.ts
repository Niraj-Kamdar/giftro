/**
 * Import from GitHub: the pure half.
 *
 * There is no OAuth in this version, so this reads GitHub's public user
 * endpoint (`api.github.com/users/:login`) server-side and maps it. Nothing a
 * client sends is trusted as data: the only thing the browser contributes is a
 * username, and every field written afterwards comes from this response. That
 * is why the endpoint is a server route rather than a browser fetch, despite
 * api.github.com being happy to answer a browser.
 *
 * Unauthenticated GitHub allows 60 requests an hour per IP and a Worker shares
 * its egress with everything else on the deployment, so a rate-limit answer is
 * an expected outcome, not an exception. Repos are deliberately not imported as
 * quests: that is a second paginated request, and a list of somebody's repos is
 * a worse first quest than the one they actually want to show.
 */

import { isRecord } from '../validation/field'
import type { Comm } from '../validation/profile'
import { cleanText } from '../validation/text'

export const GITHUB_API = 'https://api.github.com'

/** Structural, so tests can pass a stub and the real thing still fits. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export type GitHubImport = {
  username: string
  displayName: string
  bio: string | null
  /** GITHUB always, plus X and SITE when the profile names them. */
  comms: Comm[]
}

export type GitHubFailure = 'INVALID_USERNAME' | 'NOT_FOUND' | 'RATE_LIMITED' | 'UNAVAILABLE'

export type GitHubResult =
  | { ok: true; value: GitHubImport }
  | { ok: false; error: GitHubFailure; retryAfterSeconds?: number }

/** GitHub's own rule: alphanumeric, single hyphens inside, at most 39. */
const USERNAME = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/

/**
 * Accepts what people paste as well as a bare login: `@octocat`,
 * `https://github.com/octocat`, `github.com/octocat/repo`. Returns `null`
 * rather than guessing, so the form can say the field is wrong.
 */
export function normalizeGitHubUsername(raw: string): string | null {
  const value = raw
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '')
    .replace(/^@/, '')
    .split(/[/?#]/)[0]
    .replace(/\/+$/, '')

  return USERNAME.test(value) ? value : null
}

/** Codepoint-safe cap, so a 4-byte emoji is never cut in half. */
function clip(value: string, max: number): string {
  return Array.from(value).slice(0, max).join('')
}

function asString(value: unknown): string {
  return typeof value === 'string' ? cleanText(value) : ''
}

function mapUser(body: Record<string, unknown>, fallbackLogin: string): GitHubImport {
  const username = asString(body.login) || fallbackLogin
  const displayName = asString(body.name)

  const comms: Comm[] = [{ label: 'GITHUB', handle: username, tone: 'lavender' }]

  const twitter = asString(body.twitter_username).replace(/^@/, '')
  if (twitter) comms.push({ label: 'X', handle: twitter, tone: 'sky' })

  const blog = asString(body.blog).replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  if (blog && blog.length <= 120) comms.push({ label: 'SITE', handle: blog, tone: 'banana' })

  const bio = asString(body.bio)

  return {
    username,
    displayName: clip(displayName || username, 80),
    bio: bio ? clip(bio, 280) : null,
    comms,
  }
}

export async function fetchGitHubProfile(
  rawUsername: string,
  fetchImpl: FetchLike = fetch,
): Promise<GitHubResult> {
  const username = normalizeGitHubUsername(rawUsername)
  if (!username) return { ok: false, error: 'INVALID_USERNAME' }

  let response: Response
  try {
    response = await fetchImpl(`${GITHUB_API}/users/${encodeURIComponent(username)}`, {
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'Giftro (https://giftro.fun)',
        'x-github-api-version': '2022-11-28',
      },
    })
  } catch {
    return { ok: false, error: 'UNAVAILABLE' }
  }

  if (response.status === 404) return { ok: false, error: 'NOT_FOUND' }

  if (response.status === 403 || response.status === 429) {
    const remaining = response.headers.get('x-ratelimit-remaining')
    const reset = Number(response.headers.get('x-ratelimit-reset') ?? '')
    const limited = response.status === 429 || remaining === '0'
    if (limited) {
      const retryAfterSeconds =
        Number.isFinite(reset) && reset > 0
          ? Math.max(0, reset - Math.floor(Date.now() / 1000))
          : undefined
      return { ok: false, error: 'RATE_LIMITED', retryAfterSeconds }
    }
  }

  if (!response.ok) return { ok: false, error: 'UNAVAILABLE' }

  let body: unknown
  try {
    body = await response.json()
  } catch {
    return { ok: false, error: 'UNAVAILABLE' }
  }

  if (!isRecord(body) || typeof body.login !== 'string') {
    return { ok: false, error: 'UNAVAILABLE' }
  }

  return { ok: true, value: mapUser(body, username) }
}

/**
 * Folds imported comms into the rows already in the form: same label wins
 * (preserving the user's pin), unknown labels append. Blank rows stay blank,
 * so an import does not silently fill a network the person left empty.
 */
export function mergeComms(current: readonly Comm[], imported: readonly Comm[]): Comm[] {
  const next = current.map((comm) => ({ ...comm }))

  for (const comm of imported) {
    const label = comm.label.trim().toUpperCase()
    const index = next.findIndex((row) => row.label.trim().toUpperCase() === label)
    if (index === -1) next.push({ ...comm })
    else next[index] = { ...next[index], ...comm, ...(next[index].pinned ? { pinned: true } : {}) }
  }

  return next
}
