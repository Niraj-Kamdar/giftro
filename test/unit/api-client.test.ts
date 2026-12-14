/**
 * The browser client's error contract.
 *
 * Every form in the app hangs its messages off this one function, so the cases
 * that matter are the ones a server can actually produce: an error body that is
 * not JSON, a code this client has never heard of, and a code with no message
 * at all. None of them may render as a blank strip or as `undefined`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, onUnauthorized, reasonText } from '../../src/lib/api/client'

function respondWith(body: unknown, status = 200, init: ResponseInit = {}): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      typeof body === 'string'
        ? new Response(body, { status, ...init })
        : new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
            ...init,
          }),
    ),
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('the API client error fallback', () => {
  it('keeps a message the server did send', async () => {
    respondWith({ error: { code: 'HANDLE_TAKEN', message: 'That handle is taken.' } }, 409)

    const result = await api.post('/api/profile', {})
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('HANDLE_TAKEN')
      expect(result.error.message).toBe('That handle is taken.')
    }
  })

  it('falls back to a generic line for a code it does not know', async () => {
    // A proxy's HTML error page, or a server newer than this client.
    respondWith({ error: { code: 'SOMETHING_NEW' } }, 502)

    const result = await api.get('/api/thing')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('SOMETHING_NEW')
      expect(result.error.message).toBe('Something went wrong. Try again.')
    }
  })

  it('uses the known code when the server sent no message', async () => {
    respondWith({ error: { code: 'UNAUTHORIZED' } }, 401)

    const result = await api.get('/api/account')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toBe('Sign in with your wallet to do this.')
  })

  it('treats an empty or whitespace message as no message', async () => {
    respondWith({ error: { code: 'INTERNAL', message: '   ' } }, 500)

    const result = await api.get('/api/thing')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toBe('Something went wrong on our end. Try again.')
  })

  it('still has something to say when the error body is not JSON', async () => {
    respondWith('<html>bad gateway</html>', 502)

    const result = await api.get('/api/thing')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('UNKNOWN')
      expect(result.error.message).toBe('Something went wrong. Try again.')
    }
  })

  it('reports a dead connection as NETWORK rather than as a server error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('connection refused')
      }),
    )

    const result = await api.get('/api/thing')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('NETWORK')
      expect(result.error.message).toContain('Could not reach the server')
    }
  })

  it('maps field errors to reasons a person can read', async () => {
    respondWith(
      {
        error: {
          code: 'VALIDATION_FAILED',
          message: 'One or more fields were rejected.',
          fields: [
            { field: 'handle', reason: 'CHARSET' },
            { field: 'handle', reason: 'RESERVED' },
            { field: 'bio', reason: 'SOMETHING_UNMAPPED' },
          ],
        },
      },
      422,
    )

    const result = await api.post('/api/profile', {})
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.fields).toEqual({
        // First reason wins: three complaints on one input is noise.
        handle: 'Only letters, numbers and hyphens.',
        bio: 'something unmapped',
      })
    }
  })

  it('resolves a 204 as success with no value', async () => {
    respondWith('', 204)

    const result = await api.delete('/api/quest/1')
    expect(result).toEqual({ ok: true, value: undefined })
  })
})

describe('reasonText', () => {
  it('names a known reason and de-slugs an unknown one', () => {
    expect(reasonText('REQUIRED')).toBe('Required.')
    expect(reasonText('TOTALLY_NEW_REASON')).toBe('totally new reason')
  })
})

describe('onUnauthorized', () => {
  it('notifies on a 401 until the listener unsubscribes', async () => {
    const listener = vi.fn()
    const stop = onUnauthorized(listener)

    respondWith({ error: { code: 'UNAUTHORIZED', message: 'No session.' } }, 401)
    await api.get('/api/account')

    expect(listener).toHaveBeenCalledTimes(1)

    stop()
    await api.get('/api/account')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('stays quiet for failures that are not the session ending', async () => {
    const listener = vi.fn()
    const stop = onUnauthorized(listener)

    respondWith({ error: { code: 'INTERNAL', message: 'Broke.' } }, 500)
    await api.get('/api/thing')

    expect(listener).not.toHaveBeenCalled()
    stop()
  })
})
