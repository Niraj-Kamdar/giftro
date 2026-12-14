// F-034: the invite tab's job is the one-time code and the seat arithmetic.
// `api` is mocked: what matters is what the component does with an answer.

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../../lib/api/client', () => ({ api: mocks }))

import { Invites } from './Invites'

const wave = {
  id: 'w1',
  name: 'devcon',
  gated: true,
  createdBy: 'admin',
  createdAt: '2026-12-01T00:00:00.000Z',
  archivedAt: null,
  codes: [
    {
      id: 'c1',
      waveId: 'w1',
      label: 'booth',
      maxUses: 10,
      uses: 3,
      expiresAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      createdBy: 'admin',
      revokedAt: null,
    },
  ],
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset()
})

afterEach(cleanup)

describe('Invites', () => {
  it('lists a wave with its used seats', async () => {
    mocks.get.mockResolvedValue({ ok: true, value: { waves: [wave] } })
    render(<Invites />)

    expect(await screen.findByText('devcon')).toBeTruthy()
    expect(screen.getByText(/3 \/ 10 seats used/)).toBeTruthy()
    expect(screen.getByText('LIVE')).toBeTruthy()
  })

  it('shows a newly issued code once and appends it to the wave', async () => {
    mocks.get.mockResolvedValue({ ok: true, value: { waves: [wave] } })
    mocks.post.mockResolvedValue({
      ok: true,
      value: {
        code: 'GIFTRO-ABCD1-EFGH2',
        invite: { ...wave.codes[0], id: 'c2', label: 'new', uses: 0, maxUses: 2 },
      },
    })
    render(<Invites />)

    fireEvent.click(await screen.findByRole('button', { name: /code/i }))
    fireEvent.click(screen.getByRole('button', { name: /issue code/i }))

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/api/admin/invites/codes', {
        waveId: 'w1',
        label: '',
        maxUses: 1,
        expiresAt: null,
      }),
    )
    expect(await screen.findByText('GIFTRO-ABCD1-EFGH2')).toBeTruthy()
    expect(screen.getByText(/only its hash is stored/)).toBeTruthy()
  })

  it('revokes a code in place, keeping the row but losing the button', async () => {
    mocks.get.mockResolvedValue({ ok: true, value: { waves: [wave] } })
    mocks.delete.mockResolvedValue({ ok: true, value: { ok: true } })
    render(<Invites />)

    fireEvent.click(await screen.findByRole('button', { name: /revoke/i }))

    await waitFor(() =>
      expect(mocks.delete).toHaveBeenCalledWith('/api/admin/invites/codes/c1'),
    )
    expect(await screen.findByText('REVOKED')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /revoke/i })).toBeNull()
  })

  it('reports a failed load instead of an empty list', async () => {
    mocks.get.mockResolvedValue({
      ok: false,
      error: { status: 403, code: 'FORBIDDEN', message: 'Nope.', fields: {} },
    })
    render(<Invites />)

    expect(await screen.findByText('Nope.')).toBeTruthy()
  })
})
