// F-146: the queue tab's one job is to tell the truth about a drain -- including
// the case that matters most, no configured sender, where nothing was sent.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}))

vi.mock('../../lib/api/client', () => ({ api: mocks }))

import { MailQueue } from './MailQueue'

const counts = {
  notification: { pending: 3, sent: 10, failed: 1 },
  newsletter: { pending: 2, sent: 4, failed: 0 },
  subscribers: { pending: 2, confirmed: 6, unsubscribed: 1 },
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.get.mockResolvedValue({ ok: true, value: counts })
})

afterEach(cleanup)

describe('MailQueue', () => {
  it('shows both queues as counts', async () => {
    render(<MailQueue />)

    expect(await screen.findByText('NOTIFICATION OUTBOX')).toBeTruthy()
    expect(screen.getByText('3 pending')).toBeTruthy()
    expect(screen.getByText('2 pending')).toBeTruthy()
    expect(screen.getByText('6 confirmed subscribers')).toBeTruthy()
  })

  it('refuses to pretend a drain happened when no sender is configured', async () => {
    mocks.post.mockResolvedValue({
      ok: true,
      value: { sender: null, sent: 0, failed: 0, retried: 0, counts },
    })
    render(<MailQueue />)

    fireEvent.click(await screen.findByRole('button', { name: /drain now/i }))

    expect(await screen.findByText(/No sender is configured/)).toBeTruthy()
    expect(screen.queryByText(/DRAINED VIA/)).toBeNull()
  })

  it('reports sent, retrying and failed after a real drain', async () => {
    mocks.post.mockResolvedValue({
      ok: true,
      value: { sender: 'resend', sent: 4, failed: 1, retried: 2, counts },
    })
    render(<MailQueue />)

    fireEvent.click(await screen.findByRole('button', { name: /drain now/i }))

    expect(await screen.findByText('DRAINED VIA RESEND')).toBeTruthy()
    expect(screen.getByText('4 sent · 2 retrying · 1 failed')).toBeTruthy()
  })
})
