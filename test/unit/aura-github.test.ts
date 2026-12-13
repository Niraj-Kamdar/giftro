/**
 * GitHub linking: the challenge in the bio, defensive signal parsing, and the
 * three failure modes that must stay distinguishable -- no such user, rate
 * limited with a reset hint, and GitHub not answering at all.
 *
 * `fetch` is injected everywhere, so none of this reaches the network.
 */

import { describe, expect, it, vi } from 'vitest'
import {
  CHALLENGE_ALPHABET,
  CHALLENGE_LENGTH,
  bioContainsChallenge,
  challengeFromSignals,
  challengePhrase,
  fetchGitHubSignals,
  isChallengeToken,
  newChallengeToken,
  parseGitHubSignals,
  type FetchLike,
} from '../../src/lib/aura/github'

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

const user = (overrides: Record<string, unknown> = {}) => ({
  login: 'octocat',
  created_at: '2015-01-01T00:00:00Z',
  followers: 12,
  following: 3,
  public_repos: 8,
  bio: 'I build things',
  ...overrides,
})

const repos = (stars: number[]) =>
  stars.map((count, index) => ({ id: index, stargazers_count: count }))

/**
 * A fetch that answers the user endpoint and the repos endpoint separately,
 * recording what was asked for.
 */
function githubFetch(options: {
  user?: Response
  repos?: Response | (() => Response)
  onUser?: () => Response
}): { fetchImpl: FetchLike; calls: string[] } {
  const calls: string[] = []
  const fetchImpl: FetchLike = async (input) => {
    calls.push(input)
    if (input.includes('/repos')) {
      const reposResponse = options.repos ?? json([])
      return typeof reposResponse === 'function' ? reposResponse() : reposResponse
    }
    if (options.onUser) return options.onUser()
    return options.user ?? json(user())
  }
  return { fetchImpl, calls }
}

describe('the challenge token', () => {
  it('is short, unambiguous and drawn from a fixed alphabet', () => {
    const token = newChallengeToken()

    expect(token).toHaveLength(CHALLENGE_LENGTH)
    for (const character of token) expect(CHALLENGE_ALPHABET).toContain(character)
    // The four that get misread when typed by hand.
    expect(token).not.toMatch(/[0O1IL]/)
  })

  it('is different every time', () => {
    expect(newChallengeToken()).not.toBe(newChallengeToken())
  })

  it('rejects anything that is not a token', () => {
    expect(isChallengeToken('ABCD2345')).toBe(true)
    expect(isChallengeToken('ABCD234')).toBe(false)
    expect(isChallengeToken('abcd2345')).toBe(false)
    expect(isChallengeToken('ABC00000')).toBe(false)
    expect(isChallengeToken(null)).toBe(false)
  })

  it('is what the bio has to contain, case-insensitively', () => {
    const token = 'ABCD2345'
    const phrase = challengePhrase(token)

    expect(phrase).toBe('giftro:ABCD2345')
    expect(bioContainsChallenge('builder · giftro:ABCD2345', token)).toBe(true)
    expect(bioContainsChallenge('builder · GIFTRO:abcd2345', token)).toBe(true)
    expect(bioContainsChallenge('giftro:ZZZZ9999', token)).toBe(false)
    expect(bioContainsChallenge('', token)).toBe(false)
    expect(bioContainsChallenge(null, token)).toBe(false)
    expect(bioContainsChallenge('giftro:ABCD2345', 'not-a-token')).toBe(false)
  })

  it('round-trips through the pending signals blob', () => {
    expect(challengeFromSignals({ challenge: 'ABCD2345' })).toBe('ABCD2345')
    expect(challengeFromSignals({ challenge: 'nope' })).toBeNull()
    expect(challengeFromSignals({})).toBeNull()
    expect(challengeFromSignals(null)).toBeNull()
  })
})

describe('parseGitHubSignals', () => {
  it('reads the stored shape', () => {
    expect(
      parseGitHubSignals({
        login: 'octocat',
        accountCreatedAt: '2015-01-01T00:00:00Z',
        followers: 12,
        following: 3,
        publicRepos: 8,
        stars: 42,
        bio: null,
      }),
    ).toEqual({
      login: 'octocat',
      accountCreatedAt: '2015-01-01T00:00:00Z',
      followers: 12,
      following: 3,
      publicRepos: 8,
      stars: 42,
      bio: null,
    })
  })

  it('defaults everything it cannot read, and refuses a blob with no login', () => {
    expect(parseGitHubSignals({ login: 'octocat', followers: -3, stars: 'many' })).toEqual({
      login: 'octocat',
      accountCreatedAt: null,
      followers: 0,
      following: 0,
      publicRepos: 0,
      stars: null,
      bio: null,
    })
    expect(parseGitHubSignals({ followers: 1 })).toBeNull()
    expect(parseGitHubSignals(null)).toBeNull()
    expect(parseGitHubSignals('??')).toBeNull()
  })
})

describe('fetchGitHubSignals', () => {
  it('normalises what people paste before asking GitHub', async () => {
    const { fetchImpl, calls } = githubFetch({})
    await fetchGitHubSignals('https://github.com/octocat', fetchImpl)

    expect(calls[0]).toContain('/users/octocat')
  })

  it('maps the profile plus one repos call', async () => {
    const { fetchImpl, calls } = githubFetch({ repos: json(repos([3, 4])) })
    const result = await fetchGitHubSignals('@octocat', fetchImpl)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.signals).toMatchObject({
      login: 'octocat',
      accountCreatedAt: '2015-01-01T00:00:00Z',
      followers: 12,
      following: 3,
      publicRepos: 8,
      stars: 7,
      bio: 'I build things',
    })
    expect(calls).toHaveLength(2)
    expect(calls[1]).toContain('/users/octocat/repos')
  })

  it('still links when the stars call fails, with stars unknown', async () => {
    const { fetchImpl } = githubFetch({ repos: json({ message: 'nope' }, 500) })
    const result = await fetchGitHubSignals('octocat', fetchImpl)

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.signals.stars).toBeNull()
  })

  it('still links when the repos call throws', async () => {
    const { fetchImpl } = githubFetch({
      repos: () => {
        throw new Error('network down')
      },
    })
    const result = await fetchGitHubSignals('octocat', fetchImpl)

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.signals.stars).toBeNull()
  })

  it('rejects a username GitHub could not have', async () => {
    const fetchImpl = vi.fn<FetchLike>()
    expect(await fetchGitHubSignals('not a username!', fetchImpl)).toEqual({
      ok: false,
      reason: 'INVALID_USERNAME',
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('distinguishes a missing user from a rate limit from an outage', async () => {
    const missing = await fetchGitHubSignals(
      'ghost',
      githubFetch({ user: json({ message: 'Not Found' }, 404) }).fetchImpl,
    )
    expect(missing).toEqual({ ok: false, reason: 'NOT_FOUND' })

    const reset = Math.floor(Date.now() / 1000) + 120
    const limited = await fetchGitHubSignals(
      'octocat',
      githubFetch({
        user: json({ message: 'API rate limit exceeded' }, 403, {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': String(reset),
        }),
      }).fetchImpl,
    )
    expect(limited.ok).toBe(false)
    if (!limited.ok) {
      expect(limited.reason).toBe('RATE_LIMITED')
      expect(limited.retryAfterSeconds).toBeGreaterThan(60)
    }

    const tooMany = await fetchGitHubSignals(
      'octocat',
      githubFetch({ user: json({ message: 'slow down' }, 429) }).fetchImpl,
    )
    expect(tooMany).toMatchObject({ ok: false, reason: 'RATE_LIMITED' })

    const broken = await fetchGitHubSignals(
      'octocat',
      githubFetch({ user: json({ message: 'boom' }, 500) }).fetchImpl,
    )
    expect(broken).toEqual({ ok: false, reason: 'UNAVAILABLE' })

    const offline = await fetchGitHubSignals('octocat', async () => {
      throw new Error('connection refused')
    })
    expect(offline).toEqual({ ok: false, reason: 'UNAVAILABLE' })
  })

  it('treats a 403 that is not a rate limit as an outage', async () => {
    const result = await fetchGitHubSignals(
      'octocat',
      githubFetch({
        user: json({ message: 'forbidden' }, 403, { 'x-ratelimit-remaining': '42' }),
      }).fetchImpl,
    )
    expect(result).toEqual({ ok: false, reason: 'UNAVAILABLE' })
  })

  it('treats a malformed body as an outage, not as an empty account', async () => {
    const notAUser = await fetchGitHubSignals(
      'octocat',
      githubFetch({ user: json({ message: 'weird' }) }).fetchImpl,
    )
    expect(notAUser).toEqual({ ok: false, reason: 'UNAVAILABLE' })

    const notJson = await fetchGitHubSignals(
      'octocat',
      githubFetch({ user: new Response('<html>', { status: 200 }) }).fetchImpl,
    )
    expect(notJson).toEqual({ ok: false, reason: 'UNAVAILABLE' })
  })
})
