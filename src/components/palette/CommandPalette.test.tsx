import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CommandPalette } from './CommandPalette'
import { filterPalettePages } from './pages'

const { get } = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('../../lib/api/client', () => ({ api: { get } }))

const HIT = {
  handle: 'niraj',
  displayName: 'NIRAJ KAMDAR',
  title: 'BUILDER',
  kind: 'USER',
  seed: 7,
}

const open = (key = 'k', modifier: 'metaKey' | 'ctrlKey' = 'metaKey') =>
  fireEvent.keyDown(document, { key, [modifier]: true })

afterEach(cleanup)

beforeEach(() => {
  get.mockReset()
  get.mockResolvedValue({ ok: true, value: { results: [HIT] } })
})

describe('filterPalettePages', () => {
  it('offers the most useful pages when nothing is typed', () => {
    expect(filterPalettePages('', 3).map((page) => page.label)).toEqual([
      'Search',
      'Discover',
      'Skills',
    ])
  })

  it('matches the label or the hint, case-insensitively', () => {
    expect(filterPalettePages('digest').map((page) => page.label)).toEqual(['Digest'])
    expect(filterPalettePages('TAXONOMY').map((page) => page.label)).toEqual(['Skills'])
    expect(filterPalettePages('nothing-like-this')).toEqual([])
  })
})

describe('CommandPalette', () => {
  it('opens on ⌘K or Ctrl-K and closes on Escape', () => {
    render(<CommandPalette />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    open()
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    open('k', 'ctrlKey')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('toggles the shortcut closed again', () => {
    render(<CommandPalette />)
    open()
    open()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('focuses the field and lists pages before anything is typed', () => {
    render(<CommandPalette />)
    open()

    expect(screen.getByRole('combobox')).toHaveFocus()
    expect(screen.getByRole('option', { name: /Search/ })).toBeInTheDocument()
    expect(get).not.toHaveBeenCalled()
  })

  it('searches people, moves with the arrows and opens on Enter', async () => {
    const onNavigate = vi.fn()
    render(<CommandPalette onNavigate={onNavigate} />)
    open()

    // 'd' matches the hit and several pages, so there is a list to move through.
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'd' } })

    await waitFor(() => expect(get).toHaveBeenCalledTimes(1))
    expect(get.mock.calls[0][0]).toContain('/api/search?')
    expect(get.mock.calls[0][0]).toContain('q=d')

    const hit = await screen.findByText('NIRAJ KAMDAR')
    expect(hit).toBeInTheDocument()

    const options = screen.getAllByRole('option')
    expect(options[0]).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowUp' })
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' })
    expect(onNavigate).toHaveBeenCalledWith('/niraj')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows an empty line and ignores the arrows when nothing matches', async () => {
    get.mockResolvedValue({ ok: true, value: { results: [] } })
    render(<CommandPalette />)
    open()

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zzzz' } })
    expect(await screen.findByText(/Nothing by that name/)).toBeInTheDocument()
    expect(screen.queryAllByRole('option')).toEqual([])

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
    expect(screen.getByRole('combobox')).toBeInTheDocument()
  })
})
