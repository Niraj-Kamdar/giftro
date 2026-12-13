import { describe, expect, it } from 'vitest'
import {
  fetchGitHubProfile,
  mergeComms,
  normalizeGitHubUsername,
  type FetchLike,
} from '../../src/lib/onboarding/github'

const ok = (body: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

const stub = (response: Response | (() => Promise<Response>)): FetchLike =>
  async () => (typeof response === 'function' ? response() : response)

const OCTOCAT = {
  login: 'octocat',
  name: 'The Octocat',
  bio: 'A cat with a GitHub account.',
  blog: 'https://octocat.dev/',
  twitter_username: '@octo',
}

describe('normalizeGitHubUsername', () => {
  it.each([
    ['octocat', 'octocat'],
    ['  @octocat ', 'octocat'],
    ['https://github.com/octocat', 'octocat'],
    ['github.com/octocat/repo?tab=readme', 'octocat'],
    ['mona-lisa', 'mona-lisa'],
  ])('reads %s as %s', (raw, expected) => {
    expect(normalizeGitHubUsername(raw)).toBe(expected)
  })

  it.each(['', '-leading', 'trailing-', 'double--hyphen', 'has space', 'x'.repeat(40)])(
    'rejects %s',
    (raw) => {
      expect(normalizeGitHubUsername(raw)).toBeNull()
    },
  )
})

describe('fetchGitHubProfile', () => {
  it('maps name, bio and comms from the public user endpoint', async () => {
    const result = await fetchGitHubProfile('octocat', stub(ok(OCTOCAT)))
    expect(result).toEqual({
      ok: true,
      value: {
        username: 'octocat',
        displayName: 'The Octocat',
        bio: 'A cat with a GitHub account.',
        comms: [
          { label: 'GITHUB', handle: 'octocat', tone: 'lavender' },
          { label: 'X', handle: 'octo', tone: 'sky' },
          { label: 'SITE', handle: 'octocat.dev', tone: 'banana' },
        ],
      },
    })
  })

  it('falls back to the login when GitHub has no display name', async () => {
    const result = await fetchGitHubProfile(
      'octocat',
      stub(ok({ login: 'octocat', name: '', bio: null, blog: '', twitter_username: null })),
    )
    expect(result.ok && result.value.displayName).toBe('octocat')
    expect(result.ok && result.value.bio).toBeNull()
    expect(result.ok && result.value.comms).toEqual([
      { label: 'GITHUB', handle: 'octocat', tone: 'lavender' },
    ])
  })

  it('reports a missing user as NOT_FOUND', async () => {
    expect(await fetchGitHubProfile('nobody', stub(ok({ message: 'Not Found' }, 404)))).toEqual({
      ok: false,
      error: 'NOT_FOUND',
    })
  })

  it('recognises a rate limit and says when it resets', async () => {
    const reset = Math.floor(Date.now() / 1000) + 120
    const result = await fetchGitHubProfile(
      'octocat',
      stub(
        ok(
          { message: 'API rate limit exceeded' },
          403,
          { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
        ),
      ),
    )

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toBe('RATE_LIMITED')
      expect(result.retryAfterSeconds).toBeGreaterThan(100)
      expect(result.retryAfterSeconds).toBeLessThanOrEqual(120)
    }
  })

  it('does not call a plain 403 a rate limit', async () => {
    expect(await fetchGitHubProfile('octocat', stub(ok({}, 403)))).toEqual({
      ok: false,
      error: 'UNAVAILABLE',
    })
  })

  it('reports a network failure as UNAVAILABLE rather than throwing', async () => {
    expect(
      await fetchGitHubProfile('octocat', stub(() => Promise.reject(new Error('offline')))),
    ).toEqual({ ok: false, error: 'UNAVAILABLE' })
  })

  it('rejects a username before making a request', async () => {
    let called = false
    const fetchImpl: FetchLike = async () => {
      called = true
      return ok(OCTOCAT)
    }

    expect(await fetchGitHubProfile('not a username', fetchImpl)).toEqual({
      ok: false,
      error: 'INVALID_USERNAME',
    })
    expect(called).toBe(false)
  })
})

describe('mergeComms', () => {
  const current = [
    { label: 'GITHUB', handle: 'old', pinned: true },
    { label: 'TELEGRAM', handle: 'keep-me' },
  ]

  it('replaces a matching label, keeps the pin, and appends the rest', () => {
    const merged = mergeComms(current, [
      { label: 'GITHUB', handle: 'octocat', tone: 'lavender' },
      { label: 'X', handle: 'octo' },
    ])

    expect(merged).toEqual([
      { label: 'GITHUB', handle: 'octocat', tone: 'lavender', pinned: true },
      { label: 'TELEGRAM', handle: 'keep-me' },
      { label: 'X', handle: 'octo' },
    ])
  })

  it('matches labels case-insensitively and does not mutate the input', () => {
    const merged = mergeComms(current, [{ label: 'github', handle: 'octocat' }])
    expect(merged[0].handle).toBe('octocat')
    expect(current[0].handle).toBe('old')
  })
})
