/**
 * The quest list's optimistic reorder, and its rollback.
 *
 * Reordering writes `sort` back for every moved row, so it cannot be shown as
 * done until the server agrees. The optimistic update is what makes the drag
 * feel immediate; the rollback is what stops a failed write from leaving the
 * screen claiming it succeeded.
 */

import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ post: vi.fn(), patch: vi.fn(), delete: vi.fn() }))

vi.mock('../../lib/api/client', () => ({ api: mocks }))

import { QuestEditor } from './QuestEditor'
import type { Quest } from '../../lib/db/quest'

function quest(id: string, sort: number, title: string): Quest {
  return {
    id,
    profileId: 'profile-1',
    type: 'PROJECT',
    status: 'SHIPPED',
    title,
    blurb: null,
    stack: [],
    tags: [],
    link: null,
    datedOn: null,
    pinned: false,
    sort,
    visibility: 'PUBLIC',
    draft: false,
    publishAt: null,
    media: null,
    details: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

function Harness({ initial }: { initial: Quest[] }) {
  const [quests, setQuests] = useState(initial)
  return <QuestEditor handle="niraj" quests={quests} onQuestsChange={setQuests} />
}

const titles = () =>
  screen
    .getAllByRole('listitem')
    .map((row) => row.querySelector('span.block.truncate')?.textContent)

beforeEach(() => {
  mocks.post.mockReset()
  mocks.patch.mockReset()
  mocks.delete.mockReset()
})

afterEach(cleanup)

describe('reordering quests', () => {
  it('puts the old order back when the write fails', async () => {
    mocks.patch.mockResolvedValue({
      ok: false,
      error: { status: 500, code: 'INTERNAL', message: 'Could not save the order.', fields: {} },
    })

    render(<Harness initial={[quest('a', 0, 'ALPHA'), quest('b', 1, 'BETA')]} />)
    expect(titles()).toEqual(['ALPHA', 'BETA'])

    // The first row's "move down"; the last row's is disabled.
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Move down' })[0])
    })

    expect(await screen.findByText('Could not save the order.')).toBeTruthy()
    // The optimistic swap was reverted -- the list is where it started.
    expect(titles()).toEqual(['ALPHA', 'BETA'])
  })

  it('keeps the new order when every write succeeds', async () => {
    mocks.patch.mockResolvedValue({ ok: true, value: quest('a', 1, 'ALPHA') })

    render(<Harness initial={[quest('a', 0, 'ALPHA'), quest('b', 1, 'BETA')]} />)
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Move down' })[0])
    })

    expect(titles()).toEqual(['BETA', 'ALPHA'])
    expect(screen.queryByText('Could not save the order.')).toBeNull()
  })
})
