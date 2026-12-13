// The impersonation half of the moderation queue: four outcomes, evidence
// links, and the one destructive outcome asking twice. The API is mocked here;
// `test/integration/trust-policy.test.ts` covers the writes.

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModerationReport } from '../../lib/db/moderation'

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))

vi.mock('../../lib/api/client', () => ({ api: { get: mocks.get, post: mocks.post } }))

import { ModerationQueue } from './ModerationQueue'

const report = (fields: Partial<ModerationReport> = {}): ModerationReport => ({
  id: 'r1',
  subjectProfileId: 'subject',
  subjectHandle: 'bob',
  subjectDisplayName: 'Bob',
  reporterProfileId: 'reporter',
  reporterHandle: 'alice',
  reporterDisplayName: 'Alice',
  reason: 'IMPERSONATION',
  note: 'pretends to be bob',
  status: 'OPEN',
  outcome: null,
  evidence: ['https://example.com/proof'],
  createdAt: '2026-12-01T00:00:00.000Z',
  resolvedAt: null,
  resolvedBy: null,
  resolution: null,
  ...fields,
})

beforeEach(() => {
  mocks.get.mockReset()
  mocks.post.mockReset()
  mocks.get.mockResolvedValue({ ok: true, value: { reports: [report()] } })
})

afterEach(cleanup)

describe('ModerationQueue impersonation review', () => {
  it('offers four outcomes and sends the chosen one', async () => {
    mocks.post.mockResolvedValue({
      ok: true,
      value: report({ status: 'RESOLVED', outcome: 'REQUEST_CHANGE' }),
    })

    render(<ModerationQueue />)
    await screen.findByRole('heading', { name: 'Bob' })

    // Evidence is a link, not text.
    expect(screen.getByRole('link', { name: 'https://example.com/proof' })).toBeTruthy()

    for (const label of [
      'Dismiss: no impersonation',
      'Ask them to change it',
      'Rename the impostor',
      'Verify the real one',
    ]) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy()
    }

    fireEvent.click(screen.getByRole('button', { name: 'Ask them to change it' }))
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/api/admin/moderation/reports/r1', {
        decision: 'RESOLVE',
        resolution: null,
        outcome: 'REQUEST_CHANGE',
      }),
    )
  })

  it('asks before renaming somebody', async () => {
    mocks.post.mockResolvedValue({
      ok: true,
      value: report({ status: 'RESOLVED', outcome: 'RENAME' }),
    })

    render(<ModerationQueue />)
    await screen.findByRole('heading', { name: 'Bob' })

    fireEvent.click(screen.getByRole('button', { name: 'Rename the impostor' }))
    expect(mocks.post).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'CONFIRM RENAME' }))
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/api/admin/moderation/reports/r1', {
        decision: 'RESOLVE',
        resolution: null,
        outcome: 'RENAME',
      }),
    )
  })

  it('keeps the binary buttons for an ordinary report', async () => {
    mocks.get.mockResolvedValue({
      ok: true,
      value: { reports: [report({ reason: 'SPAM', evidence: [] })] },
    })

    render(<ModerationQueue />)
    await screen.findByRole('heading', { name: 'Bob' })

    expect(screen.getByRole('button', { name: 'RESOLVE' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'DISMISS' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Rename the impostor' })).toBeNull()
  })
})
