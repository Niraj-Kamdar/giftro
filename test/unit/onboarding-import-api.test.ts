/**
 * The import endpoint's contract, without a worker: it authenticates, sends
 * GitHub's answer onward, and never echoes a field the client sent.
 */

import { beforeAll, describe, expect, it } from 'vitest'
import { handleGitHubImport } from '../../src/lib/onboarding/import'
import type { FetchLike } from '../../src/lib/onboarding/github'
import { post } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

let session: Awaited<ReturnType<typeof createSessionFixture>>
beforeAll(() => {
  session = createSessionFixture()
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const stub = (response: Response): FetchLike => async () => response

async function request(body: unknown): Promise<Request> {
  return post(body, authHeaders(await session.walletToken(WALLET)))
}

describe('POST /api/import/github', () => {
  it('needs a session before it spends a GitHub request', async () => {
    let called = false
    const fetchImpl: FetchLike = async () => {
      called = true
      return json({})
    }

    const response = await handleGitHubImport(post({ username: 'octocat' }), session.config, fetchImpl)
    expect(response.status).toBe(401)
    expect(called).toBe(false)
  })

  it('requires a username', async () => {
    const response = await handleGitHubImport(
      await request({}),
      session.config,
      stub(json({})),
    )
    expect(response.status).toBe(422)
    const body = (await response.json()) as { error: { fields: unknown } }
    expect(body.error.fields).toEqual([{ field: 'username', reason: 'REQUIRED' }])
  })

  it('returns GitHub\'s answer, ignoring everything else the client sent', async () => {
    const response = await handleGitHubImport(
      await request({
        username: 'octocat',
        displayName: 'EVIL NAME',
        bio: 'EVIL BIO',
        comms: [{ label: 'GITHUB', handle: 'evil' }],
      }),
      session.config,
      stub(
        json({
          login: 'octocat',
          name: 'The Octocat',
          bio: 'A cat with a GitHub account.',
        }),
      ),
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      username: 'octocat',
      displayName: 'The Octocat',
      bio: 'A cat with a GitHub account.',
      comms: [{ label: 'GITHUB', handle: 'octocat', tone: 'lavender' }],
    })
  })

  it('passes a missing user through as 404', async () => {
    const response = await handleGitHubImport(
      await request({ username: 'nobody' }),
      session.config,
      stub(json({ message: 'Not Found' }, 404)),
    )
    expect(response.status).toBe(404)
  })

  it('turns a rate limit into 429 with a retry hint', async () => {
    const reset = Math.floor(Date.now() / 1000) + 60
    const response = await handleGitHubImport(
      await request({ username: 'octocat' }),
      session.config,
      stub(
        new Response('{}', {
          status: 403,
          headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
        }),
      ),
    )

    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBeTruthy()
    const body = (await response.json()) as { error: { code: string } }
    expect(body.error.code).toBe('RATE_LIMITED')
  })

  it('reports an unreachable GitHub as a 502 in the same envelope', async () => {
    const response = await handleGitHubImport(
      await request({ username: 'octocat' }),
      session.config,
      async () => {
        throw new Error('offline')
      },
    )

    expect(response.status).toBe(502)
    const body = (await response.json()) as { error: { code: string; message: string } }
    expect(body.error.code).toBe('IMPORT_FAILED')
    expect(body.error.message).toMatch(/github/i)
  })
})
