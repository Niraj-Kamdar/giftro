// The org queue is a decision screen: filter the rows, read the claim, and
// approve or reject once. These tests cover the filtering and the two things a
// decision must do — send the right body and move the row out of the way.

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrgRequest } from '../../lib/db/orgRequest'

const mocks = vi.hoisted(() => ({ post: vi.fn() }))

vi.mock('../../lib/api/client', () => ({ api: { post: mocks.post } }))

import { OrgQueue } from './OrgQueue'

const FIXED = '2026-12-01T00:00:00.000Z'

const orgRequest = (fields: Partial<OrgRequest> = {}): OrgRequest => ({
  id: 'r1',
  handle: 'acme',
  contact: 'ops@acme.dev',
  note: null,
  profile: { handle: 'acme', kind: 'ORG', displayName: 'ACME', joinedOn: '2025-01-01' },
  ownerId: null,
  status: 'PENDING',
  decidedAt: null,
  decisionNote: null,
  profileId: null,
  claimedBy: null,
  createdAt: FIXED,
  updatedAt: FIXED,
  ...fields,
})

const cardFor = (name: string) =>
  within(screen.getByRole('heading', { name }).closest('article') as HTMLElement)

beforeEach(() => {
  mocks.post.mockReset()
})

afterEach(cleanup)

describe('OrgQueue', () => {
  it('starts on PENDING, with a count, and filters on request', () => {
    render(
      <OrgQueue
        requests={[
          orgRequest({ id: 'r1', handle: 'acme', profile: { handle: 'acme', kind: 'ORG', displayName: 'ACME', joinedOn: '2025-01-01' } }),
          orgRequest({
            id: 'r2',
            handle: 'beta',
            status: 'APPROVED',
            profile: { handle: 'beta', kind: 'ORG', displayName: 'BETA', joinedOn: '2025-01-01' },
          }),
        ]}
      />,
    )

    expect(screen.getByRole('button', { name: 'PENDING · 1' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'ACME' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'BETA' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'APPROVED' }))
    expect(screen.getByRole('heading', { name: 'BETA' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'ACME' })).toBeNull()
  })

  it('says so when a filter has nothing in it', () => {
    render(<OrgQueue requests={[]} />)
    expect(screen.getByText('Nothing here.')).toBeTruthy()
  })

  it('warns when the wanted handle already belongs to someone', () => {
    render(
      <OrgQueue
        requests={[
          orgRequest({
            claimedBy: { handle: 'acme', kind: 'USER', displayName: 'Acme Person' },
          }),
        ]}
      />,
    )

    expect(screen.getByText(/already a person/i)).toBeTruthy()
    expect(screen.getByText('MOVE HOLDER TO')).toBeTruthy()
  })

  it('names an org conflict as an org', () => {
    render(
      <OrgQueue requests={[orgRequest({ claimedBy: { handle: 'acme', kind: 'ORG', displayName: 'Acme Org' } })]} />,
    )
    expect(screen.getByText(/already an org/i)).toBeTruthy()
  })

  it('does not warn about a decided request, whose holder is itself', () => {
    render(
      <OrgQueue
        requests={[
          orgRequest({
            status: 'APPROVED',
            claimedBy: { handle: 'acme', kind: 'ORG', displayName: 'Acme Org' },
          }),
        ]}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'ALL' }))
    expect(screen.queryByText(/already/i)).toBeNull()
  })

  it('approves with the note and the handle to move the holder to', async () => {
    const pending = orgRequest({
      claimedBy: { handle: 'acme', kind: 'USER', displayName: 'Acme Person' },
    })
    mocks.post.mockResolvedValue({ ok: true, value: { request: { ...pending, status: 'APPROVED' } } })

    render(<OrgQueue requests={[pending]} />)

    fireEvent.change(screen.getByPlaceholderText("Verified from the org's X account."), {
      target: { value: '  checked their X  ' },
    })
    fireEvent.change(screen.getByPlaceholderText('acme-1'), { target: { value: 'acme-1' } })
    fireEvent.click(cardFor('ACME').getByRole('button', { name: 'APPROVE' }))

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/api/admin/org-request/r1', {
        decision: 'APPROVE',
        note: 'checked their X',
        releaseTo: 'acme-1',
      }),
    )
    // The decided row is patched in place, so the PENDING filter drops it.
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'ACME' })).toBeNull())
  })

  it('surfaces a refused decision on the card', async () => {
    mocks.post.mockResolvedValue({
      ok: false,
      error: { status: 409, code: 'ALREADY_DECIDED', message: 'Already decided.', fields: {} },
    })

    render(<OrgQueue requests={[orgRequest()]} />)
    fireEvent.click(cardFor('ACME').getByRole('button', { name: 'REJECT' }))

    expect(await screen.findByText('Already decided.')).toBeTruthy()
  })

  it('offers a retry after a failed decision, with the same body', async () => {
    const pending = orgRequest()
    mocks.post
      .mockResolvedValueOnce({
        ok: false,
        error: { status: 500, code: 'INTERNAL', message: 'Could not save that.', fields: {} },
      })
      .mockResolvedValueOnce({
        ok: true,
        value: { request: { ...pending, status: 'REJECTED' } },
      })

    render(<OrgQueue requests={[pending]} />)
    fireEvent.click(cardFor('ACME').getByRole('button', { name: 'REJECT' }))

    expect(await screen.findByText('Could not save that.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'RETRY' }))

    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2))
    expect(mocks.post.mock.calls[1]).toEqual(mocks.post.mock.calls[0])
    // The retry succeeded, so the decided row leaves the PENDING filter.
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'ACME' })).toBeNull())
  })
})
