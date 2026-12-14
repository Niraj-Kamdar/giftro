/**
 * The session store's reaction to a 401.
 *
 * The cookie is HttpOnly, so expiry is invisible until a request comes back
 * unauthorized. What must happen then: the store stops claiming an address it
 * can no longer use, and remembers *why* so the UI can offer RECONNECT instead
 * of silently turning into a signed-out page.
 */

import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api/client'
import { clearSession, refreshSession, useSession, type SessionState } from './useSession'

function Probe() {
  const session = useSession()
  return <output data-testid="state">{JSON.stringify(session)}</output>
}

const state = (): SessionState => JSON.parse(screen.getByTestId('state').textContent!)

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

function stubFetch(session: () => Response, other: () => Response = () => json({}, 200)): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith('/api/auth/session') ? session() : other(),
    ),
  )
}

beforeEach(() => {
  // The store is module-level and outlives a test; start from a known answer.
  clearSession()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('useSession and an expired cookie', () => {
  it('drops the stale address and flags the expiry when a request 401s', async () => {
    stubFetch(
      () => json({ address: WALLET, profile: null }),
      () => json({ error: { code: 'UNAUTHORIZED', message: 'No session.' } }, 401),
    )
    await refreshSession()

    render(<Probe />)
    expect(state()).toMatchObject({ address: WALLET, expired: false })

    await act(async () => {
      await api.get('/api/account/sessions')
    })

    expect(state()).toEqual({
      checked: true,
      address: null,
      profile: null,
      expired: true,
    })
  })

  it('does not call a plain signed-out 401 an expiry', async () => {
    stubFetch(() => json({}, 401), () => json({}, 401))

    render(<Probe />)
    await act(async () => {
      await api.get('/api/account/sessions')
    })

    expect(state()).toMatchObject({ address: null, expired: false })
  })

  it('clears the expiry once a reconnect succeeds', async () => {
    stubFetch(
      () => json({ address: WALLET, profile: null }),
      () => json({ error: { code: 'UNAUTHORIZED', message: 'No session.' } }, 401),
    )
    await refreshSession()
    render(<Probe />)
    await act(async () => {
      await api.get('/api/account/sessions')
    })
    expect(state().expired).toBe(true)

    await act(async () => {
      await refreshSession()
    })
    expect(state()).toMatchObject({ address: WALLET, expired: false })
  })

  it('an explicit sign-out is not an expiry', async () => {
    stubFetch(() => json({ address: WALLET, profile: null }))
    await refreshSession()
    render(<Probe />)

    act(() => clearSession())

    expect(state()).toMatchObject({ address: null, expired: false })
  })
})
