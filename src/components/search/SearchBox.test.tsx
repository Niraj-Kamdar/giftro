import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SearchBox } from './SearchBox'

type Hit = {
  handle: string
  displayName: string
  title: string | null
  kind: 'USER' | 'ORG'
  seed: number | null
}

const HITS: Hit[] = Array.from({ length: 10 }, (_, index) => ({
  handle: `alpha-${index + 1}`,
  displayName: `ALPHA ${index + 1}`,
  title: index === 0 ? 'BUILDER' : null,
  // 4 orgs, 6 people.
  kind: index % 3 === 0 ? 'ORG' : 'USER',
  seed: index,
}))

const respond = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

const calls: URL[] = []

const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = new URL(String(input), 'https://giftro.fun')
  calls.push(url)

  if (url.pathname === '/api/search') {
    const q = (url.searchParams.get('q') ?? '').toLowerCase()
    const kind = url.searchParams.get('kind') ?? 'ALL'
    const page = Number(url.searchParams.get('page') ?? '1')
    const pageSize = Number(url.searchParams.get('pageSize') ?? '8')

    const matched = HITS.filter(
      (hit) =>
        (!q || hit.handle.includes(q) || hit.displayName.toLowerCase().includes(q)) &&
        (kind === 'ALL' || hit.kind === kind),
    )
    const start = (page - 1) * pageSize

    return respond({
      results: matched.slice(start, start + pageSize),
      total: matched.length,
      page,
      pageSize,
      pageCount: Math.ceil(matched.length / pageSize),
    })
  }

  if (url.pathname.startsWith('/api/handle/')) {
    // Taken, so the claim row never competes with the rows under test.
    return respond({ handle: url.pathname.split('/').pop(), valid: true, available: false })
  }

  throw new Error(`unexpected request ${url}`)
})

const input = () => screen.getByRole('searchbox', { name: /search giftro/i })

/** Types, then runs both debounces (search 250ms, handle check 300ms). */
const type = async (value: string) => {
  fireEvent.change(input(), { target: { value } })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400)
  })
}

const searchCalls = () => calls.filter((url) => url.pathname === '/api/search')

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  calls.length = 0
  fetchMock.mockClear()
  // The URL-adoption tests write to history; the next one starts at /app.
  window.history.pushState({}, '', '/')
  // Prefetch links outlive the component on purpose; the next test starts clean.
  document.head.querySelectorAll('link[rel="prefetch"]').forEach((link) => link.remove())
})

describe('SearchBox', () => {
  it('renders result cards with handle, display name, title and kind', async () => {
    render(<SearchBox />)
    await type('alpha')

    expect(screen.getByText('ALPHA 1')).toBeTruthy()
    expect(screen.getByText(/BUILDER/)).toBeTruthy()
    expect(screen.getAllByText('ORG').length).toBeGreaterThan(0)
    expect(screen.getAllByText('USER').length).toBeGreaterThan(0)

    const first = screen.getAllByRole('link')[0]
    expect(first.getAttribute('href')).toBe('/alpha-1')
    expect(first.getAttribute('aria-label')).toMatch(/open alpha 1/i)
    // The preview link is reachable by Tab, not only by the arrow keys.
    expect(first.tabIndex).toBe(0)

    expect(screen.getByText('8 of 10')).toBeTruthy()
  })

  it('narrows by kind through the API rather than in memory', async () => {
    render(<SearchBox />)
    await type('alpha')
    expect(screen.getAllByText('USER').length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: 'ORG' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })

    expect(searchCalls().at(-1)?.searchParams.get('kind')).toBe('ORG')
    expect(screen.queryByText('ALPHA 2')).toBeNull()
    expect(screen.getByText('ALPHA 4')).toBeTruthy()
    expect(screen.getByText('4 of 4')).toBeTruthy()
  })

  it('sends availability and badge-kind filters to the API', async () => {
    render(<SearchBox />)
    await type('alpha')

    fireEvent.change(screen.getByLabelText(/filter by availability/i), {
      target: { value: 'HIRING' },
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })
    expect(searchCalls().at(-1)?.searchParams.get('availability')).toBe('HIRING')

    fireEvent.change(screen.getByLabelText(/filter by badge kind/i), {
      target: { value: 'AWARD' },
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })
    const last = searchCalls().at(-1)
    expect(last?.searchParams.get('badgeKind')).toBe('AWARD')
    // The earlier filter survives the second change: they compose.
    expect(last?.searchParams.get('availability')).toBe('HIRING')
  })

  it('adopts a badge and a location from the URL', async () => {
    window.history.pushState({}, '', '/app?q=alpha&badge=template-1&location=bangkok')
    render(<SearchBox />)
    // The adoption effect sets state in a microtask; flush it before advancing
    // the search debounce, or the timer is scheduled after the clock moved.
    await act(async () => {})
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })

    const last = searchCalls().at(-1)
    expect(last?.searchParams.get('q')).toBe('alpha')
    expect(last?.searchParams.get('badge')).toBe('template-1')
    expect(last?.searchParams.get('location')).toBe('bangkok')

    // Both arrive as chips, and clearing one drops it from the next request.
    fireEvent.click(screen.getByTitle(/clear the location filter/i))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })
    expect(searchCalls().at(-1)?.searchParams.get('location')).toBeNull()
    expect(searchCalls().at(-1)?.searchParams.get('badge')).toBe('template-1')
  })

  it('appends the next page from load more', async () => {
    render(<SearchBox />)
    await type('alpha')

    expect(screen.getByText('8 of 10')).toBeTruthy()
    expect(screen.queryByText('ALPHA 9')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /load more/i }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(screen.getByText('ALPHA 9')).toBeTruthy()
    expect(screen.getByText('10 of 10')).toBeTruthy()
    expect(searchCalls().at(-1)?.searchParams.get('page')).toBe('2')
  })

  it('prefetches a profile on result hover and focus, once per handle', async () => {
    render(<SearchBox />)
    await type('alpha')

    const [first, second] = screen.getAllByRole('link')
    fireEvent.mouseOver(first)
    const prefetched = () =>
      [...document.head.querySelectorAll('link[rel="prefetch"]')].map((link) =>
        link.getAttribute('href'),
      )

    expect(prefetched()).toEqual(['/alpha-1'])

    // Focus is the keyboard path to the same link, and must not double-fetch.
    fireEvent.focus(first)
    expect(prefetched()).toEqual(['/alpha-1'])

    fireEvent.focus(second)
    expect(prefetched()).toEqual(['/alpha-1', '/alpha-2'])
  })

  it('prefetches the next page on intent and reuses it on click', async () => {
    render(<SearchBox />)
    await type('alpha')

    const before = searchCalls().length
    const more = screen.getByRole('button', { name: /load more/i })

    fireEvent.mouseOver(more)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(searchCalls()).toHaveLength(before + 1)
    expect(searchCalls().at(-1)?.searchParams.get('page')).toBe('2')

    fireEvent.click(more)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })

    // The click consumed the prefetched response rather than asking again.
    expect(searchCalls()).toHaveLength(before + 1)
    expect(screen.getByText('10 of 10')).toBeTruthy()
  })

  it('shows an empty state and closes the panel on Escape', async () => {
    render(<SearchBox />)
    await type('zzzz')

    expect(screen.getByText('Nobody here by that name yet.')).toBeTruthy()

    fireEvent.keyDown(input(), { key: 'Escape' })
    expect(screen.queryByText('Nobody here by that name yet.')).toBeNull()
  })

  it('moves the active row with the arrow keys', async () => {
    render(<SearchBox />)
    await type('alpha')

    const links = screen.getAllByRole('link')
    expect(links[0].getAttribute('aria-current')).toBe('true')
    expect(links[1].getAttribute('aria-current')).toBeNull()

    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    expect(links[1].getAttribute('aria-current')).toBe('true')

    fireEvent.keyDown(input(), { key: 'ArrowUp' })
    expect(links[0].getAttribute('aria-current')).toBe('true')
  })
})
