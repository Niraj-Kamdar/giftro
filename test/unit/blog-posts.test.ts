import { describe, expect, it } from 'vitest'
import {
  filterPublished,
  formatPostDate,
  paginate,
  readingTimeMinutes,
  relatedPosts,
  sortPostsByDate,
} from '../../src/lib/blog/posts'

type TestPost = {
  id: string
  body?: string
  data: {
    title: string
    description: string
    date: Date
    author: string
    tags: string[]
  }
}

const post = (id: string, date: string, tags: string[] = []): TestPost => ({
  id,
  body: '',
  data: { title: id, description: `${id} description`, date: new Date(date), author: 'Niraj Kamdar', tags },
})

describe('sortPostsByDate', () => {
  it('sorts newest first, not by slug string', () => {
    const sorted = sortPostsByDate([
      post('1-oldest', '2026-01-01'),
      post('3-newest', '2026-03-01'),
      post('2-middle', '2026-02-01'),
    ])

    expect(sorted.map((entry) => entry.id)).toEqual(['3-newest', '2-middle', '1-oldest'])
  })

  it('sorts a two-digit slug by date, not by slug string', () => {
    const sorted = sortPostsByDate([post('10-ten', '2026-01-01'), post('2-two', '2026-02-01')])

    expect(sorted.map((entry) => entry.id)).toEqual(['2-two', '10-ten'])
  })

  it('breaks a date tie numerically, so 2-... stays before 10-...', () => {
    const sameDate = '2026-08-25'
    const sorted = sortPostsByDate([post('10-ten', sameDate), post('2-two', sameDate)])

    expect(sorted.map((entry) => entry.id)).toEqual(['2-two', '10-ten'])
  })

  it('does not mutate the input array', () => {
    const original = [post('1-a', '2026-01-01'), post('2-b', '2026-02-01')]
    const copy = [...original]
    sortPostsByDate(original)

    expect(original).toEqual(copy)
  })
})

describe('filterPublished', () => {
  it('keeps published rows and treats a missing row as a draft', () => {
    const entries = [post('1-live', '2026-01-01'), post('2-draft', '2026-01-02'), post('3-untoggled', '2026-01-03')]
    const states = [
      { slug: '1-live', published: true },
      { slug: '2-draft', published: false },
    ]

    expect(filterPublished(entries, states).map((entry) => entry.id)).toEqual(['1-live'])
  })
})

describe('paginate', () => {
  const posts = Array.from({ length: 7 }, (_, index) => post(`${index + 1}-post`, '2026-01-01'))

  it('splits a partial last page and reports both directions', () => {
    const first = paginate(posts, 1, 6)
    expect(first.items).toHaveLength(6)
    expect(first.totalItems).toBe(7)
    expect(first.totalPages).toBe(2)
    expect(first.hasPrev).toBe(false)
    expect(first.hasNext).toBe(true)

    const second = paginate(posts, 2, 6)
    expect(second.items.map((entry) => entry.id)).toEqual(['7-post'])
    expect(second.hasPrev).toBe(true)
    expect(second.hasNext).toBe(false)
  })

  it('has no next page when the count divides evenly', () => {
    const twelve = Array.from({ length: 12 }, (_, index) => post(`${index + 1}-post`, '2026-01-01'))
    const last = paginate(twelve, 2, 6)

    expect(last.items).toHaveLength(6)
    expect(last.totalPages).toBe(2)
    expect(last.hasNext).toBe(false)
  })

  it('clamps out-of-range and non-numeric pages instead of rendering an empty page', () => {
    expect(paginate(posts, 0, 6).page).toBe(1)
    expect(paginate(posts, -3, 6).page).toBe(1)
    expect(paginate(posts, 99, 6).page).toBe(2)
    expect(paginate(posts, Number.NaN, 6).page).toBe(1)
    expect(paginate(posts, 2.9, 6).page).toBe(2)
  })

  it('treats an empty list as one empty page', () => {
    const empty = paginate([], 5, 6)
    expect(empty.items).toEqual([])
    expect(empty.page).toBe(1)
    expect(empty.totalPages).toBe(1)
    expect(empty.hasPrev).toBe(false)
    expect(empty.hasNext).toBe(false)
  })
})

describe('relatedPosts', () => {
  const current = post('1-current', '2026-01-01', ['astro', 'performance'])

  it('ranks shared tags first, then fills with recent posts', () => {
    const posts = [
      current,
      post('2-both-tags', '2026-01-02', ['astro', 'performance']),
      post('3-one-tag', '2026-01-03', ['astro']),
      post('4-unrelated-newer', '2026-01-05', ['minting']),
      post('5-unrelated-older', '2026-01-04', ['gif']),
    ]

    expect(relatedPosts(current, posts, 3).map((entry) => entry.id)).toEqual([
      '2-both-tags',
      '3-one-tag',
      '4-unrelated-newer',
    ])
  })

  it('falls back to recent posts when nothing shares a tag', () => {
    const posts = [
      current,
      post('2-a', '2026-01-02', ['x']),
      post('3-b', '2026-01-03', ['y']),
      post('4-c', '2026-01-04', ['z']),
    ]

    expect(relatedPosts(current, posts, 3).map((entry) => entry.id)).toEqual(['4-c', '3-b', '2-a'])
  })

  it('never includes the current post and never exceeds the limit', () => {
    const posts = [current, ...Array.from({ length: 10 }, (_, index) => post(`${index + 2}-other`, '2026-02-01', ['astro']))]
    const related = relatedPosts(current, posts, 3)

    expect(related).toHaveLength(3)
    expect(related.map((entry) => entry.id)).not.toContain('1-current')
  })
})

describe('readingTimeMinutes', () => {
  it('rounds up at 200 words per minute with a one-minute floor', () => {
    expect(readingTimeMinutes(Array(200).fill('word').join(' '))).toBe(1)
    expect(readingTimeMinutes(Array(201).fill('word').join(' '))).toBe(2)
    expect(readingTimeMinutes(Array(400).fill('word').join(' '))).toBe(2)
    expect(readingTimeMinutes('')).toBe(1)
    expect(readingTimeMinutes(null)).toBe(1)
    expect(readingTimeMinutes(undefined)).toBe(1)
  })
})

describe('formatPostDate', () => {
  it('formats in UTC so a date does not slip a day west of Greenwich', () => {
    expect(formatPostDate(new Date('2026-08-25'))).toBe('Aug 25, 2026')
    expect(formatPostDate(new Date('2021-03-01'))).toBe('Mar 1, 2021')
  })
})
