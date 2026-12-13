// The trust console: the reclaim preview must say why something is refused
// before anything is pressed, and a reclaim takes two clicks. The API rules are
// tested in `test/integration/trust-policy.test.ts`; this is the screen.

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../../lib/api/client', () => ({
  api: { get: mocks.get, post: mocks.post, delete: mocks.delete },
}))

import { TrustReview } from './TrustReview'

const failure = (message: string) => ({
  ok: false as const,
  error: { status: 409, code: 'FORBIDDEN', message, fields: {} },
})

const PREVIEW = {
  profile: {
    id: 'p1',
    handle: 'sleepy',
    displayName: 'Sleepy',
    kind: 'USER' as const,
    ownerId: null,
    verified: false,
    minted: false,
    quests: 0,
    updatedAt: '2025-01-01T00:00:00.000Z',
  },
  assessments: [
    { reason: 'DORMANT' as const, eligible: true, ageDays: 400 },
    {
      reason: 'SQUATTING' as const,
      eligible: false,
      refusal: 'NOT_SQUATTED',
      message: 'Not squatting: it needs 90+ days without a change AND no quests.',
    },
    {
      reason: 'IMPERSONATION' as const,
      eligible: false,
      refusal: 'NO_IMPERSONATION_REPORT',
      message: 'No open impersonation report names this profile.',
    },
  ],
}

beforeEach(() => {
  mocks.get.mockReset()
  mocks.post.mockReset()
  mocks.delete.mockReset()
  // The sanctions panel loads on mount.
  mocks.get.mockImplementation((path: string) =>
    path === '/api/admin/sanctions'
      ? Promise.resolve({ ok: true, value: { entries: [] } })
      : Promise.resolve(failure('not found')),
  )
})

afterEach(cleanup)

describe('TrustReview', () => {
  it('previews the refusals and sends a reclaim only after confirming', async () => {
    mocks.get.mockImplementation((path: string) => {
      if (path === '/api/admin/sanctions') {
        return Promise.resolve({ ok: true, value: { entries: [] } })
      }
      if (path.startsWith('/api/admin/reclaim?')) {
        return Promise.resolve({ ok: true, value: PREVIEW })
      }
      return Promise.resolve(failure('not found'))
    })
    mocks.post.mockResolvedValue({
      ok: true,
      value: { profile: { handle: 'sleepy-r123456' } },
    })

    render(<TrustReview />)

    fireEvent.change(screen.getByPlaceholderText('squatted-name'), {
      target: { value: 'sleepy' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'CHECK' }))

    expect(await screen.findByText(/Not squatting/)).toBeTruthy()
    expect(screen.getByText(/No open impersonation report/)).toBeTruthy()

    // RENAME-like caution: the first press only arms the button.
    fireEvent.click(screen.getByRole('button', { name: 'RECLAIM' }))
    expect(mocks.post).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'CONFIRM RECLAIM' }))

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/api/admin/reclaim', {
        handle: 'sleepy',
        reason: 'DORMANT',
        note: null,
      }),
    )
    expect(await screen.findByText(/was reclaimed/)).toBeTruthy()
  })

  it('removes a sanctions entry from the list', async () => {
    const address = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
    mocks.get.mockImplementation((path: string) =>
      path === '/api/admin/sanctions'
        ? Promise.resolve({
            ok: true,
            value: {
              entries: [
                {
                  address,
                  source: 'OFAC SDN',
                  reason: null,
                  addedBy: 'ops',
                  addedAt: '2026-01-01',
                },
              ],
            },
          })
        : Promise.resolve(failure('not found')),
    )
    mocks.delete.mockResolvedValue({ ok: true, value: undefined })

    render(<TrustReview />)

    const remove = await screen.findByRole('button', { name: `Remove ${address}` })
    fireEvent.click(remove)

    await waitFor(() =>
      expect(mocks.delete).toHaveBeenCalledWith(
        `/api/admin/sanctions/${encodeURIComponent(address)}`,
      ),
    )
    await waitFor(() => expect(screen.queryByText(address)).toBeNull())
  })

  it('shows what the retention sweep deleted', async () => {
    mocks.post.mockResolvedValue({
      ok: true,
      value: { swept: { analytics: 2, adminAudit: 1 } },
    })

    render(<TrustReview />)
    fireEvent.click(await screen.findByRole('button', { name: 'RUN SWEEP' }))

    expect(await screen.findByText('analytics: 2 · adminAudit: 1')).toBeTruthy()
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/retention', {})
  })
})
