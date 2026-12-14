// An empty state's job is the action, so both shapes of it are pinned: a link
// when it leaves the surface, a button when it stays.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EmptyState } from './EmptyState'
import { Bell } from '../icons'

afterEach(cleanup)

describe('EmptyState', () => {
  it('shows the title, the explanation and an icon', () => {
    const { container } = render(
      <EmptyState icon={Bell} title="NOTHING YET">
        Badges and mints land here.
      </EmptyState>,
    )

    expect(screen.getByText('NOTHING YET')).toBeTruthy()
    expect(screen.getByText('Badges and mints land here.')).toBeTruthy()
    expect(container.querySelector('svg')).toBeTruthy()
  })

  it('renders a link action when the next step is another page', () => {
    render(<EmptyState title="NO QUESTS" action={{ label: 'BROWSE GIFTROS', href: '/app' }} />)

    const link = screen.getByRole('link', { name: /browse giftros/i })
    expect(link.getAttribute('href')).toBe('/app')
  })

  it('renders a button action when the next step is on this surface', () => {
    const onClick = vi.fn()
    render(<EmptyState title="NO QUESTS" action={{ label: 'ADD QUEST', onClick }} />)

    fireEvent.click(screen.getByRole('button', { name: /add quest/i }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('offers nothing when the caller has nothing to offer', () => {
    render(<EmptyState title="NO MATCHES" />)
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
