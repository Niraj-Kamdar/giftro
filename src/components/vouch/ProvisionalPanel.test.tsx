// The contest half of the member console: provisional Aura is labelled, and
// contesting posts the cycle it belongs to. The API is mocked.

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ post: vi.fn() }))

vi.mock('../../lib/api/client', () => ({ api: { post: mocks.post } }))

import { ProvisionalPanel } from './ProvisionalPanel'

const vesting = {
  id: 'v1',
  aura: 100,
  vested: 0,
  contested: 0,
  provisional: 100,
  status: 'VESTING' as const,
  startsAt: '2026-12-01T00:00:00.000Z',
  endsAt: '2026-12-31T00:00:00.000Z',
}

const move = {
  cycleId: 'c1',
  resolvedAt: '2026-12-01T00:00:00.000Z',
  contestEndsAt: '2099-12-04T00:00:00.000Z',
  delta: 60,
  contestStatus: null,
}

beforeEach(() => mocks.post.mockReset())
afterEach(cleanup)

describe('ProvisionalPanel', () => {
  it('labels vesting Aura as provisional and never as settled', () => {
    render(
      <ProvisionalPanel vesting={[vesting]} contestable={[]} contests={[]} onChanged={() => {}} />,
    )
    expect(screen.getAllByText('PROVISIONAL')).toHaveLength(2) // section heading + badge
    expect(screen.getByText('+100 AURA')).toBeTruthy()
    expect(screen.getByText(/can be voted down/)).toBeTruthy()
  })

  it('contests the cycle the movement came from', async () => {
    mocks.post.mockResolvedValue({ ok: true, value: { delta: 60 } })
    const onChanged = vi.fn()

    render(
      <ProvisionalPanel vesting={[]} contestable={[move]} contests={[]} onChanged={onChanged} />,
    )

    fireEvent.click(screen.getByRole('button', { name: /CONTEST/ }))
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/api/vouch/contest', { cycleId: 'c1' }),
    )
    expect(await screen.findByText(/Contest filed/)).toBeTruthy()
    expect(onChanged).toHaveBeenCalled()
  })

  it('shows a filed contest instead of the action', () => {
    render(
      <ProvisionalPanel
        vesting={[]}
        contestable={[{ ...move, contestStatus: 'OPEN' }]}
        contests={[
          {
            id: 'k1',
            cycleId: 'c1',
            handle: 'niraj',
            delta: 60,
            reason: null,
            status: 'OPEN',
            createdAt: '2026-12-02T00:00:00.000Z',
            decidedAt: null,
            resolution: null,
          },
        ]}
        onChanged={() => {}}
      />,
    )

    expect(screen.getByText('CONTEST OPEN')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /CONTEST/ })).toBeNull()
  })

  it('surfaces a refused contest', async () => {
    mocks.post.mockResolvedValue({
      ok: false,
      error: {
        status: 409,
        code: 'ALREADY_EXISTS',
        message: 'You already contested that cycle.',
        fields: {},
      },
    })

    render(
      <ProvisionalPanel vesting={[]} contestable={[move]} contests={[]} onChanged={() => {}} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /CONTEST/ }))

    expect(await screen.findByText('You already contested that cycle.')).toBeTruthy()
  })
})
