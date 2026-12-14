/**
 * The OG card route's answers that do not need a PNG: a miss and a cache hit.
 *
 * Both are decided before any rendering, which is exactly why they are worth
 * pinning -- an unknown handle must be a 404, not a renderer failure, and a
 * matching ETag must short-circuit before the (expensive) render.
 *
 * A hand-built D1 stands in for the database: this is the handler's reaction to
 * a row, and booting workerd for two queries would buy nothing. `workers-og` is
 * imported by the module under test but never reached by these cases.
 */

import { describe, expect, it } from 'vitest'
import { handleGetOgImage, ogEtag } from '../../src/lib/api/og'
import { expectStatus } from '../helpers/api'

/** Just enough D1 for `findProfileByHandle`: prepare → bind → first. */
function dbWith(row: unknown): D1Database {
  return {
    prepare: () => ({ bind: () => ({ first: async () => row }) }),
  } as unknown as D1Database
}

/** Fonts are static assets; a test that never renders must never ask for them. */
const fetchAsset = async (): Promise<Response> => {
  throw new Error('the renderer should not have run')
}

const request = (path: string, headers: HeadersInit = {}) =>
  new Request(`https://giftro.fun${path}`, { headers })

describe('GET /api/og/:handle.png', () => {
  it('404s an unknown handle rather than failing to render it', async () => {
    const response = await handleGetOgImage(
      dbWith(null),
      'ghost',
      request('/api/og/ghost.png'),
      fetchAsset,
    )

    const body = await expectStatus<{ error: { code: string; message: string } }>(response, 404)
    expect(body.error.code).toBe('NOT_FOUND')
    expect(body.error.message).toBe('No such profile.')
  })

  it('304s a matching ETag before it renders anything', async () => {
    const row = { handle: 'niraj', rev: 7 }
    const response = await handleGetOgImage(
      dbWith(row),
      'niraj',
      request('/api/og/niraj.png', { 'if-none-match': ogEtag({ handle: 'niraj', rev: 7 }) }),
      fetchAsset,
    )

    expect(response.status).toBe(304)
    expect(response.headers.get('etag')).toBe('"og-niraj-7"')
  })
})
