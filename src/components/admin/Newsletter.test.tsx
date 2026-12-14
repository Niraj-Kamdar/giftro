// F-049 / F-110: the compose tab. `api` is mocked; what matters is that it
// reads the audience as counts, posts to the ADMIN endpoint, and reports what
// was queued without ever rendering an address.

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}))

vi.mock('../../lib/api/client', () => ({ api: mocks }))

import { Newsletter } from './Newsletter'

const summary = {
  audience: { pending: 2, confirmed: 5, unsubscribed: 1 },
  issues: [
    {
      id: 'i1',
      subject: 'Last week',
      createdBy: 'admin@example.dev',
      createdAt: '2026-12-07T00:00:00.000Z',
      queued: 4,
    },
  ],
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.get.mockResolvedValue({ ok: true, value: summary })
})

afterEach(cleanup)

describe('Newsletter', () => {
  it('shows the audience as counts and the issue history', async () => {
    render(<Newsletter />)

    expect(await screen.findByText('CONFIRMED')).toBeTruthy()
    expect(screen.getByText('5')).toBeTruthy()
    expect(screen.getByText('Last week')).toBeTruthy()
    expect(screen.getByText(/4 queued/)).toBeTruthy()
  })

  it('queues an issue through the admin endpoint and reports the count', async () => {
    mocks.post.mockResolvedValue({ ok: true, value: { queued: 5, recipients: 5, issueId: 'i2' } })
    render(<Newsletter />)

    fireEvent.change(await screen.findByPlaceholderText('This week on Giftro'), {
      target: { value: 'New issue' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: /body/i }), {
      target: { value: 'Hello there.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /queue issue/i }))

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/api/admin/newsletter', {
        subject: 'New issue',
        body: 'Hello there.',
      }),
    )
    expect(await screen.findByText(/5 messages queued/)).toBeTruthy()
    // Refreshes the history from the server after a queue.
    expect(mocks.get).toHaveBeenCalledTimes(2)
  })

  it('reports a refused queue instead of claiming success', async () => {
    mocks.post.mockResolvedValue({
      ok: false,
      error: { status: 422, code: 'VALIDATION_FAILED', message: 'Rejected.', fields: {} },
    })
    render(<Newsletter />)

    fireEvent.change(await screen.findByPlaceholderText('This week on Giftro'), {
      target: { value: 'New issue' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: /body/i }), {
      target: { value: 'Hello there.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /queue issue/i }))

    expect(await screen.findByText('Rejected.')).toBeTruthy()
    expect(screen.queryByText(/messages queued/)).toBeNull()
  })
})
