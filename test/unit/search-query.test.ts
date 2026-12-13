import { describe, expect, it } from 'vitest'
import { MAX_SEARCH_QUERY_LENGTH, parseSearchParams } from '../../src/lib/api/search'
import {
  DEFAULT_SEARCH_PAGE_SIZE,
  MAX_SEARCH_PAGE,
  MAX_SEARCH_PAGE_SIZE,
  escapeLike,
  toFtsMatchQuery,
} from '../../src/lib/db/search'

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
  })

  it('clamps pageSize to a positive, hard-capped integer', () => {
    expect(value({ pageSize: '0' }).pageSize).toBe(DEFAULT_SEARCH_PAGE_SIZE)
    expect(value({ pageSize: '-4' }).pageSize).toBe(DEFAULT_SEARCH_PAGE_SIZE)
    expect(value({ pageSize: 'nope' }).pageSize).toBe(DEFAULT_SEARCH_PAGE_SIZE)
    expect(value({ pageSize: '3' }).pageSize).toBe(3)
    expect(value({ pageSize: '9999' }).pageSize).toBe(MAX_SEARCH_PAGE_SIZE)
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
})
