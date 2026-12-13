/**
 * The request-body cap in `readJsonBody`.
 *
 * Every field cap in `validation/` applies after the body has already been
 * parsed, so this is the one bound that protects the parse itself. Tested here
 * rather than through an endpoint because it is shared by every endpoint.
 */

import { describe, expect, it } from 'vitest'
import { apiErrorResponse, readJsonBody } from '../../src/lib/api/http'

const post = (body: string) =>
  new Request('https://giftro.fun/api/profile', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  })

describe('readJsonBody', () => {
  it('parses an ordinary body', async () => {
    const result = await readJsonBody(post(JSON.stringify({ handle: 'niraj' })))
    expect(result).toEqual({ ok: true, body: { handle: 'niraj' } })
  })

  it('distinguishes malformed JSON from a rejected field', async () => {
    const result = await readJsonBody(post('{ not json'))
    expect(result.ok).toBe(false)
    if (result.ok) return

    expect(result.response.status).toBe(400)
    expect(await result.response.json()).toEqual({
      error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' },
    })
  })

  it('refuses a body past the cap before parsing it', async () => {
    const result = await readJsonBody(post(JSON.stringify({ bio: 'a'.repeat(70 * 1024) })))
    expect(result.ok).toBe(false)
    if (result.ok) return

    expect(result.response.status).toBe(413)
    expect(await result.response.json()).toEqual({
      error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large.' },
    })
  })
})

// X-081: an uncaught failure must never reach the client. The helper takes
// only a path, so there is no channel for SQL, a stack or a D1 message to
// travel through even if the caller has one.
describe('apiErrorResponse', () => {
  it('answers a generic envelope for an API path', async () => {
    const response = apiErrorResponse('/api/profile/niraj')!
    expect(response.status).toBe(500)
    expect(response.headers.get('content-type')).toContain('application/json')

    const body = await response.text()
    expect(body).not.toMatch(/SQLITE|D1_ERROR|Error:|at \w+\./)
    expect(JSON.parse(body)).toEqual({
      error: { code: 'INTERNAL', message: 'Something went wrong on our end. Try again.' },
    })
  })

  it('steps aside for a page, so Astro renders its own 500', () => {
    expect(apiErrorResponse('/niraj')).toBeNull()
    expect(apiErrorResponse('/')).toBeNull()
  })

  it('treats the bare /api prefix as the API', () => {
    expect(apiErrorResponse('/api')).not.toBeNull()
    expect(apiErrorResponse('/apiary')).toBeNull()
  })
})
