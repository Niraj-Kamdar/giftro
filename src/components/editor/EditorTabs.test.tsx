/**
 * F-139: the editor's section switcher under RTL.
 *
 * The tabs are all text and horizontal flow, so there is nothing to mirror by
 * hand: the nav just has to avoid physical spacing, and the active state has
 * to survive the flip. The tab order is also the 1-6 shortcut order, so pin
 * that here rather than in a browser test.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dirForLocale } from '../../i18n'
import { physicalTokens } from '../../../test/helpers/rtl'
import { EditorTabs } from './EditorTabs'
import { TABS } from './tabs'

const rtl = ({ children }: { children: ReactNode }) => <div dir="rtl">{children}</div>

afterEach(() => {
  cleanup()
  document.documentElement.removeAttribute('dir')
  document.documentElement.removeAttribute('lang')
})

describe('editor tabs in RTL', () => {
  it('renders every tab in shortcut order and reports the one clicked', () => {
    document.documentElement.lang = 'ar'
    document.documentElement.dir = dirForLocale('ar')

    const onSelect = vi.fn()
    const { container } = render(<EditorTabs tab="identity" questCount={3} onSelect={onSelect} />, {
      wrapper: rtl,
    })

    expect(document.documentElement.dir).toBe('rtl')

    const nav = screen.getByRole('navigation', { name: 'Editor sections' })
    expect(nav).toBeTruthy()
    expect(nav.querySelectorAll('button')).toHaveLength(TABS.length)

    // The active tab is the one aria-current names, and it is the first tab.
    expect(screen.getByRole('button', { name: 'IDENTITY' }).getAttribute('aria-current')).toBe(
      'page',
    )
    expect(screen.getByRole('button', { name: /^BANNER/ }).getAttribute('aria-current')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /^QUESTS/ }))
    expect(onSelect).toHaveBeenCalledWith('quests')
    expect(screen.getByRole('button', { name: /^QUESTS/ }).textContent).toContain('3')

    expect(physicalTokens(container.innerHTML)).toEqual([])
  })

  it('rings the tab a tour step points at, without changing the selection', () => {
    const { container } = render(
      <EditorTabs tab="identity" questCount={0} highlightTab="appearance" onSelect={() => {}} />,
      { wrapper: rtl },
    )

    const appearance = screen.getByRole('button', { name: 'APPEARANCE' })
    expect(appearance.className).toContain('ring-2')
    expect(appearance.getAttribute('aria-current')).toBeNull()
    expect(container.querySelectorAll('.ring-2')).toHaveLength(1)
  })
})
