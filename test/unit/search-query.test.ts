import { describe, expect, it } from 'vitest'
import { MAX_SEARCH_QUERY_LENGTH, parseSearchParams } from '../../src/lib/api/search'
import {
  DEFAULT_SEARCH_PAGE_SIZE,
  MAX_SEARCH_PAGE,
  MAX_SEARCH_PAGE_SIZE,
  escapeLike,
  normalizeLocation,
  toFtsMatchQuery,
} from '../../src/lib/db/search'
import { MAX_LOCATION } from '../../src/lib/validation/profile'

const parse = (input: Record<string, string> = {}) =>
  parseSearchParams(new URLSearchParams(input))

const value = (input: Record<string, string> = {}) => {
  const result = parse(input)
  if (!result.ok) throw new Error(`expected ok, got ${result.field}: ${result.reason}`)
  return result.value
}

describe('parseSearchParams', () => {
  it('defaults to an unbounded first page of everything', () => {
    expect(value()).toEqual({
      query: '',
      kind: 'ALL',
      sort: 'relevance',
      page: 1,
      pageSize: DEFAULT_SEARCH_PAGE_SIZE,
    })
  })

  it('truncates the query to the cap rather than rejecting it', () => {
    expect(value({ q: 'x'.repeat(MAX_SEARCH_QUERY_LENGTH + 50) }).query).toHaveLength(
      MAX_SEARCH_QUERY_LENGTH,
    )
  })

  it('normalises kind and sort case and rejects anything else', () => {
    expect(value({ kind: 'org', sort: 'NEWEST' })).toMatchObject({
      kind: 'ORG',
      sort: 'newest',
    })

    expect(parse({ kind: 'ADMIN' })).toEqual({
      ok: false,
      field: 'kind',
      reason: 'NOT_ALLOWED',
    })
    expect(parse({ sort: 'aura' })).toEqual({
      ok: false,
      field: 'sort',
      reason: 'NOT_ALLOWED',
    })
  })

  it('clamps page to a positive, bounded integer', () => {
    expect(value({ page: '0' }).page).toBe(1)
    expect(value({ page: '-4' }).page).toBe(1)
    expect(value({ page: 'nope' }).page).toBe(1)
    expect(value({ page: '2.9' }).page).toBe(2)
    expect(value({ page: '99999' }).page).toBe(MAX_SEARCH_PAGE)
    // Boundaries are inclusive: the cap itself is a page, one past it is not.
    expect(value({ page: String(MAX_SEARCH_PAGE) }).page).toBe(MAX_SEARCH_PAGE)
    expect(value({ page: String(MAX_SEARCH_PAGE + 1) }).page).toBe(MAX_SEARCH_PAGE)
    expect(value({ page: 'Infinity' }).page).toBe(1)
  })

  it('clamps pageSize to a positive, hard-capped integer', () => {
    expect(value({ pageSize: '0' }).pageSize).toBe(DEFAULT_SEARCH_PAGE_SIZE)
    expect(value({ pageSize: '-4' }).pageSize).toBe(DEFAULT_SEARCH_PAGE_SIZE)
    expect(value({ pageSize: 'nope' }).pageSize).toBe(DEFAULT_SEARCH_PAGE_SIZE)
    expect(value({ pageSize: '3' }).pageSize).toBe(3)
    expect(value({ pageSize: '9999' }).pageSize).toBe(MAX_SEARCH_PAGE_SIZE)
    expect(value({ pageSize: String(MAX_SEARCH_PAGE_SIZE) }).pageSize).toBe(MAX_SEARCH_PAGE_SIZE)
    expect(value({ pageSize: 'Infinity' }).pageSize).toBe(DEFAULT_SEARCH_PAGE_SIZE)
  })

  it('passes badge, availability and location filters through', () => {
    expect(
      value({ badgeKind: 'award', availability: 'hiring', badge: 't-1', location: ' Bangkok ' }),
    ).toMatchObject({
      badgeKind: 'AWARD',
      availability: 'HIRING',
      badgeTemplateId: 't-1',
      location: 'Bangkok',
    })
  })

  it('rejects a badge kind or availability outside the closed sets', () => {
    expect(parse({ badgeKind: 'TROPHY' })).toEqual({
      ok: false,
      field: 'badgeKind',
      reason: 'NOT_ALLOWED',
    })
    expect(parse({ availability: 'SLEEPY' })).toEqual({
      ok: false,
      field: 'availability',
      reason: 'NOT_ALLOWED',
    })
  })

  it('bounds a pasted location and template id', () => {
    expect(parse({ location: 'x'.repeat(MAX_LOCATION + 1) })).toEqual({
      ok: false,
      field: 'location',
      reason: 'TOO_LONG',
    })
    expect(parse({ badge: 'x'.repeat(65) })).toEqual({
      ok: false,
      field: 'badge',
      reason: 'TOO_LONG',
    })
  })
})

describe('normalizeLocation', () => {
  it('trims and folds case, leaving internal spacing alone', () => {
    expect(normalizeLocation('  Bangkok ')).toBe('bangkok')
    expect(normalizeLocation('New York')).toBe('new york')
    // The expression index is on exactly this expression, so folding inner
    // whitespace here would make the filter disagree with the group.
    expect(normalizeLocation('New  York')).toBe('new  york')
  })
})

describe('escapeLike', () => {
  it('backslash-escapes every LIKE wildcard and the escape character itself', () => {
    expect(escapeLike('50% off_now\\today')).toBe('50\\% off\\_now\\\\today')
  })

  it('leaves ordinary text alone', () => {
    expect(escapeLike('niraj-kamdar')).toBe('niraj-kamdar')
  })
})

describe('toFtsMatchQuery', () => {
  it('quotes the whole query as one prefix phrase', () => {
    expect(toFtsMatchQuery('niraj')).toBe('"niraj"*')
  })

  it('never lets operators out as syntax', () => {
    expect(toFtsMatchQuery('OR NOT AND')).toBe('"OR NOT AND"*')
    expect(toFtsMatchQuery('title:niraj')).toBe('"title:niraj"*')
  })

  it('doubles embedded quotes so the phrase stays closed', () => {
    expect(toFtsMatchQuery('say "hi"')).toBe('"say ""hi"""*')
  })

  it('quotes every FTS5 metacharacter, so none survives as syntax', () => {
    for (const raw of ['*', 'a*', '-neg', '^first', 'NEAR(a b)', '(group)', 'col:value', 'a AND b']) {
      const query = toFtsMatchQuery(raw)
      // The only syntax left is the one pair of quotes and the trailing `*`.
      expect(query.startsWith('"'), raw).toBe(true)
      expect(query.endsWith('"*'), raw).toBe(true)
      expect(query.slice(1, -2).replace(/""/g, '')).not.toContain('"')
    }
  })
})
