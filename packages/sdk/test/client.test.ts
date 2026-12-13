import { describe, expect, it } from 'vitest'
import {
  GiftroApiError,
  GiftroClient,
  GiftroError,
  GiftroNetworkError,
  GIFTRO_API_URL,
} from '../src/index'

type Call = { url: URL; init: RequestInit | undefined }

const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

function clientWith(response: () => Response, baseUrl?: string) {
  const calls: Call[] = []
  const client = new GiftroClient({
    apiKey: 'gft_ab12cd34ef56_' + 'a'.repeat(64),
    ...(baseUrl === undefined ? {} : { baseUrl }),
    fetch: async (input, init) => {
      calls.push({ url: input instanceof URL ? input : new URL(String(input)), init })
      return response()
    },
  })
  return { client, calls }
}

const authHeader = (call: Call) => new Headers(call.init?.headers).get('authorization')

describe('GiftroClient', () => {
  it('needs an API key', () => {
    expect(() => new GiftroClient({ apiKey: '' })).toThrow(GiftroError)
    expect(() => new GiftroClient({ apiKey: '   ' })).toThrow(GiftroError)
  })

  it('defaults to the production origin and sends the bearer header', async () => {
    const { client, calls } = clientWith(() => jsonResponse({ id: 'p1' }))
    await client.getProfile('niraj')

    expect(calls[0]!.url.origin + calls[0]!.url.pathname).toBe(`${GIFTRO_API_URL}/api/v1/profiles/niraj`)
    expect(authHeader(calls[0]!)).toMatch(/^Bearer gft_/)
    expect(new Headers(calls[0]!.init?.headers).get('accept')).toBe('application/json')
  })

  it('normalises a base URL with a trailing slash', async () => {
    const { client, calls } = clientWith(() => jsonResponse({}), 'https://sandbox.giftro.fun/')
    await client.listOrgs()
    expect(calls[0]!.url.href).toBe('https://sandbox.giftro.fun/api/v1/orgs')
  })

  it('encodes a handle into one path segment', async () => {
    const { client, calls } = clientWith(() => jsonResponse({}))
    await client.getProfile('a/b c')
    expect(calls[0]!.url.pathname).toBe('/api/v1/profiles/a%2Fb%20c')
  })

  it('builds the profile list query and omits unset parameters', async () => {
    const { client, calls } = clientWith(() => jsonResponse({ profiles: [], total: 0 }))
    await client.listProfiles({ kind: 'ORG', q: 'sol', page: 2, pageSize: 10 })

    const params = calls[0]!.url.searchParams
    expect(params.get('kind')).toBe('ORG')
    expect(params.get('q')).toBe('sol')
    expect(params.get('page')).toBe('2')
    expect(params.get('pageSize')).toBe('10')

    await client.listProfiles()
    expect(calls[1]!.url.search).toBe('')
  })

  it('builds the search query', async () => {
    const { client, calls } = clientWith(() =>
      jsonResponse({ results: [], total: 0, page: 1, pageSize: 8, pageCount: 0 }),
    )
    await client.search({ q: 'nir', kind: 'USER', sort: 'newest', page: 1, pageSize: 8 })

    const params = calls[0]!.url.searchParams
    expect(params.get('q')).toBe('nir')
    expect(params.get('kind')).toBe('USER')
    expect(params.get('sort')).toBe('newest')
    expect(params.get('page')).toBe('1')
    expect(params.get('pageSize')).toBe('8')
  })

  it('parses a success body', async () => {
    const { client } = clientWith(() =>
      jsonResponse({ id: 'p1', handle: 'niraj', kind: 'USER', displayName: 'Niraj' }),
    )
    const profile = await client.getProfile('niraj')
    expect(profile).toMatchObject({ id: 'p1', handle: 'niraj', kind: 'USER' })
  })

  it('throws the envelope as GiftroApiError, fields included', async () => {
    const { client } = clientWith(() =>
      jsonResponse(
        {
          error: {
            code: 'VALIDATION_FAILED',
            message: 'One or more fields were rejected.',
            fields: [{ field: 'kind', reason: 'NOT_ALLOWED' }],
          },
        },
        422,
      ),
    )

    const error = await client.listProfiles({ kind: 'USER' }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(GiftroApiError)
    const apiError = error as GiftroApiError
    expect(apiError.status).toBe(422)
    expect(apiError.code).toBe('VALIDATION_FAILED')
    expect(apiError.message).toBe('One or more fields were rejected.')
    expect(apiError.fields).toEqual([{ field: 'kind', reason: 'NOT_ALLOWED' }])
  })

  it('falls back to the status when the body is not an envelope', async () => {
    const { client } = clientWith(() => new Response('<html>nope</html>', { status: 401 }))
    const error = (await client.getProfile('niraj').catch((caught: unknown) => caught)) as GiftroApiError
    expect(error).toBeInstanceOf(GiftroApiError)
    expect(error.code).toBe('HTTP_401')
    expect(error.status).toBe(401)
    expect(error.message).toContain('401')
  })

  it('carries retry-after on a 429', async () => {
    const { client } = clientWith(() =>
      jsonResponse(
        { error: { code: 'RATE_LIMITED', message: 'Too many requests.' } },
        429,
        { 'retry-after': '17' },
      ),
    )
    const error = (await client.search({ q: 'x' }).catch((caught: unknown) => caught)) as GiftroApiError
    expect(error.code).toBe('RATE_LIMITED')
    expect(error.retryAfterSeconds).toBe(17)
  })

  it('wraps a transport failure in GiftroNetworkError', async () => {
    const client = new GiftroClient({
      apiKey: 'gft_test',
      fetch: async () => {
        throw new TypeError('fetch failed')
      },
    })
    const error = await client.getProfile('niraj').catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(GiftroNetworkError)
    expect((error as GiftroNetworkError).cause).toBeInstanceOf(TypeError)
  })

  it('wraps an invalid JSON success body in GiftroNetworkError', async () => {
    const { client } = clientWith(() => new Response('not json', { status: 200 }))
    await expect(client.getProfile('niraj')).rejects.toBeInstanceOf(GiftroNetworkError)
  })
})
