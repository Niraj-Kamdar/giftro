// The admin blog list is the one mutable thing on that page, and it has three
// states worth pinning: loading, the list, and the publish toggle deciding
// optimistically-ish in place. `api` is mocked because the component's job is
// what it does with an answer, not how the answer is fetched.

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))

vi.mock('../../lib/api/client', () => ({ api: { get: mocks.get, post: mocks.post } }))

import { BlogPosts } from './BlogPosts'

const posts = [
  {
    slug: 'a-published',
    title: 'Published post',
    description: 'One that is live.',
    published: true,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    slug: 'b-draft',
    title: 'Draft post',
    description: 'One that is not.',
    published: false,
    updatedAt: null,
  },
]

beforeEach(() => {
  mocks.get.mockReset()
  mocks.post.mockReset()
})

afterEach(cleanup)

describe('BlogPosts', () => {
  it('says it is loading before the list arrives', () => {
    mocks.get.mockReturnValue(new Promise(() => {}))
    render(<BlogPosts />)

    expect(screen.getByText('Loading…')).toBeTruthy()
  })

  it('lists each post with its publish state and the action that flips it', async () => {
    mocks.get.mockResolvedValue({ ok: true, value: { posts } })
    render(<BlogPosts />)

    expect(await screen.findByText('Published post')).toBeTruthy()
    expect(screen.getByText('PUBLISHED')).toBeTruthy()
    expect(screen.getByText('DRAFT')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'UNPUBLISH' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'PUBLISH' })).toBeTruthy()
  })

  it('shows the error instead of an empty list when the fetch fails', async () => {
    mocks.get.mockResolvedValue({
      ok: false,
      error: { status: 500, code: 'INTERNAL', message: 'Could not read posts.', fields: {} },
    })
    render(<BlogPosts />)

    expect(await screen.findByText('Could not read posts.')).toBeTruthy()
  })

  it('publishes a draft, then renders the new state from the response', async () => {
    mocks.get.mockResolvedValue({ ok: true, value: { posts } })
    mocks.post.mockResolvedValue({
      ok: true,
      value: { published: true, updatedAt: '2026-12-13T00:00:00.000Z' },
    })
    render(<BlogPosts />)

    fireEvent.click(await screen.findByRole('button', { name: 'PUBLISH' }))

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/api/admin/blog-post/b-draft', { published: true }),
    )
    // Scoped to the draft's own row: the already-published post also has an
    // UNPUBLISH button, so an unscoped query would match the wrong one.
    const row = within(screen.getByText('Draft post').closest('li') as HTMLElement)
    await waitFor(() => expect(row.getByRole('button', { name: 'UNPUBLISH' })).toBeTruthy())
  })

  it('disables the button while the toggle is in flight', async () => {
    mocks.get.mockResolvedValue({ ok: true, value: { posts } })
    let settle!: (value: unknown) => void
    mocks.post.mockReturnValue(new Promise((resolve) => (settle = resolve)))
    render(<BlogPosts />)

    fireEvent.click(await screen.findByRole('button', { name: 'PUBLISH' }))

    const saving = await screen.findByRole('button', { name: 'SAVING…' })
    expect(saving).toBeDisabled()

    settle({ ok: true, value: { published: true, updatedAt: '2026-12-13T00:00:00.000Z' } })
    await screen.findByRole('button', { name: 'UNPUBLISH' })
  })

  it('reports a failed toggle rather than pretending it saved', async () => {
    mocks.get.mockResolvedValue({ ok: true, value: { posts } })
    mocks.post.mockResolvedValue({
      ok: false,
      error: { status: 500, code: 'INTERNAL', message: 'Could not save that.', fields: {} },
    })
    render(<BlogPosts />)

    fireEvent.click(await screen.findByRole('button', { name: 'PUBLISH' }))

    expect(await screen.findByText('Could not save that.')).toBeTruthy()
  })
})
