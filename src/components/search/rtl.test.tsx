/**
 * F-139: search results under RTL.
 *
 * The results panel is the densest row in the app: a leading icon, a title,
 * a kind chip, a trailing "VIEW" and an arrow. Under RTL the row has to keep
 * its reading order from the inline start, and the arrow has to point the way
 * the eye travels. jsdom can check the classes that decide both.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dirForLocale } from '../../i18n'
import { physicalTokens } from '../../../test/helpers/rtl'
import { SearchBox } from './SearchBox'

const respond = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = new URL(String(input), 'https://giftro.fun')

  if (url.pathname === '/api/search') {
    return respond({
      results: [
        {
          handle: 'alpha-1',
          displayName: 'ALPHA 1',
          title: 'BUILDER',
          kind: 'USER',
          seed: 1,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 8,
      pageCount: 1,
    })
  }

  if (url.pathname.startsWith('/api/handle/')) {
    return respond({ handle: url.pathname.split('/').pop(), valid: true, available: false })
  }

  throw new Error(`unexpected request ${url}`)
})

const rtl = ({ children }: { children: ReactNode }) => <div dir="rtl">{children}</div>

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  fetchMock.mockClear()
  document.documentElement.removeAttribute('dir')
  document.documentElement.removeAttribute('lang')
})

async function type(value: string) {
  fireEvent.change(screen.getByRole('searchbox', { name: /search giftro/i }), {
    target: { value },
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400)
  })
}

describe('search results in RTL', () => {
  it('reads from the inline start and points the row arrow at the reading direction', async () => {
    document.documentElement.lang = 'ar'
    document.documentElement.dir = dirForLocale('ar')

    const { container } = render(<SearchBox />, { wrapper: rtl })
    await type('alpha')

    expect(document.documentElement.dir).toBe('rtl')

    // The panel aligns its rows to the inline start, not to a fixed left edge.
    const panel = screen.getByRole('region', { name: /search results/i })
    expect(panel.className).toContain('text-start')
    expect(panel.className).not.toContain('text-left')

    // The leading search icon sits on the start side, mirrored from `left-3`.
    const field = screen.getByRole('searchbox')
    const fieldIcon = field.parentElement?.querySelector('svg')
    expect(fieldIcon?.getAttribute('class')).toContain('start-3')
    expect(fieldIcon?.getAttribute('class')).not.toContain('left-3')

    // The row's trailing arrow flips with the paragraph, since "view" is the
    // direction the row goes, not a fixed compass point.
    const row = screen.getAllByRole('link')[0]
    const arrow = Array.from(row.querySelectorAll('svg')).find((svg) =>
      svg.getAttribute('class')?.includes('rtl:rotate-180'),
    )
    expect(arrow).toBeTruthy()

    expect(physicalTokens(container.innerHTML)).toEqual([])
  })
})
