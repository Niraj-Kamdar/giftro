// The admin vouch console: the list, the preview table, the two-click commit
// and the contest decision. The API is mocked; the point is what the console
// sends and what it shows before anything is sent.

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VouchPreview } from '../../lib/aura/vouch'

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))

vi.mock('../../lib/api/client', () => ({ api: { get: mocks.get, post: mocks.post } }))

import { VouchCycle } from './VouchCycle'

const cycle = {
  id: 'c1',
  status: 'OPEN' as const,
  openedAt: '2026-12-01T00:00:00.000Z',
  closesAt: '2026-12-31T00:00:00.000Z',
  resolvedAt: null,
  contestEndsAt: null,
  summary: null,
  createdAt: '2026-12-01T00:00:00.000Z',
}

const preview: VouchPreview = {
  config: {} as VouchPreview['config'],
  profiles: [
    {
      profileId: 'p1',
      handle: 'niraj',
      auraBefore: 1_000,
      upWeight: 40,
      downWeight: 0,
      netWeight: 40,
      voters: 2,
      targetRaw: 40,
      targetDelta: 40,
      voterRaw: 10,
      voterDelta: 10,
      delta: 50,
      auraAfter: 1_050,
      clipped: { target: false, voter: false, atZero: false },
    },
    {
      profileId: 'p2',
      handle: 'quiet',
      auraBefore: 200,
      upWeight: 0,
      downWeight: 0,
      netWeight: 0,
      voters: 0,
      targetRaw: 0,
      targetDelta: 0,
      voterRaw: 0,
      voterDelta: 0,
      delta: 0,
      auraAfter: 200,
      clipped: { target: false, voter: false, atZero: false },
    },
  ],
  rejected: [],
  totals: {
    profiles: 2,
    votes: 2,
    countedVotes: 2,
    rejectedVotes: 0,
    upWeight: 40,
    downWeight: 0,
    netWeight: 40,
    targetDelta: 40,
    voterDelta: 10,
    auraGained: 50,
    auraLost: 0,
    movedUp: 1,
    movedDown: 0,
    unchanged: 1,
    clippedTargets: 0,
    clippedVoters: 0,
  },
}

const routes = () => {
  mocks.get.mockImplementation((path: string) => {
    if (path === '/api/admin/vouch/cycles') {
      return Promise.resolve({
        ok: true,
        value: { cycles: [cycle], open: { id: 'c1' }, config: {}, limits: {} },
      })
    }
    if (path === '/api/admin/vouch/contests') {
      return Promise.resolve({
        ok: true,
        value: {
          contests: [
            {
              id: 'k1',
              cycleId: 'c1',
              handle: 'niraj',
              delta: 50,
              reason: 'looks like a ring',
              status: 'OPEN',
              createdAt: '2026-12-02T00:00:00.000Z',
              decidedAt: null,
              resolution: null,
            },
          ],
        },
      })
    }
    if (path === '/api/admin/vouch/cycles/c1/preview') {
      return Promise.resolve({ ok: true, value: { cycle, preview } })
    }
    return Promise.resolve({ ok: false, error: { message: `unexpected ${path}` } })
  })
}

beforeEach(() => {
  mocks.get.mockReset()
  mocks.post.mockReset()
  routes()
})

afterEach(cleanup)

describe('VouchCycle', () => {
  it('lists the cycle and disables OPEN while one is open', async () => {
    render(<VouchCycle />)

    expect(await screen.findByText('c1')).toBeTruthy()
    expect(screen.getByRole('button', { name: /OPEN CYCLE/ })).toBeDisabled()
    expect(screen.getByText(/one cycle is open/)).toBeTruthy()
  })

  it('previews every moved profile with its before and after', async () => {
    render(<VouchCycle />)
    fireEvent.click(await screen.findByRole('button', { name: /PREVIEW/ }))

    expect(await screen.findByText('niraj')).toBeTruthy()
    expect(screen.getByText('1000')).toBeTruthy()
    expect(screen.getByText('+50')).toBeTruthy()
    // The unmoved row is filtered out by default.
    expect(screen.queryByText('quiet')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'ONLY MOVED' }))
    expect(await screen.findByText('quiet')).toBeTruthy()
  })

  it('commits only on the second click', async () => {
    mocks.post.mockResolvedValue({ ok: true, value: { cycle: { ...cycle, status: 'RESOLVED' } } })

    render(<VouchCycle />)
    const commit = await screen.findByRole('button', { name: /COMMIT/ })

    fireEvent.click(commit)
    expect(mocks.post).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /CONFIRM COMMIT/ })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /CONFIRM COMMIT/ }))
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/api/admin/vouch/cycles/c1/resolve', {}),
    )
  })

  it('upholds a contest with the decision and a resolution', async () => {
    mocks.post.mockResolvedValue({
      ok: true,
      value: {
        id: 'k1',
        cycleId: 'c1',
        handle: 'niraj',
        delta: 50,
        reason: 'looks like a ring',
        status: 'UPHELD',
        createdAt: '2026-12-02T00:00:00.000Z',
        decidedAt: '2026-12-03T00:00:00.000Z',
        resolution: 'Contest upheld; movement reversed.',
      },
    })

    render(<VouchCycle />)
    fireEvent.click(await screen.findByRole('button', { name: /UPHOLD/ }))

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/api/admin/vouch/contests/k1', {
        decision: 'UPHELD',
        resolution: 'Contest upheld; movement reversed.',
      }),
    )
    expect(await screen.findByText(/Contest upheld/)).toBeTruthy()
  })

  it('surfaces a refused action', async () => {
    mocks.post.mockResolvedValue({
      ok: false,
      error: { status: 409, code: 'ALREADY_DECIDED', message: 'Already resolved.', fields: {} },
    })

    render(<VouchCycle />)
    fireEvent.click(await screen.findByRole('button', { name: /COMMIT/ }))
    fireEvent.click(screen.getByRole('button', { name: /CONFIRM COMMIT/ }))

    expect(await screen.findByText('Already resolved.')).toBeTruthy()
  })
})
