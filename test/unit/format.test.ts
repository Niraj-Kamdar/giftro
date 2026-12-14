import { describe, expect, it } from 'vitest'
import { formatDate, formatDateTime, formatNumber } from '../../src/lib/format'

describe('formatNumber', () => {
  it('groups digits with the app locale, not the machine locale', () => {
    expect(formatNumber(1234567)).toBe('1,234,567')
    expect(formatNumber(0)).toBe('0')
    expect(formatNumber(-42)).toBe('-42')
  })

  it('renders a non-finite number as zero rather than NaN', () => {
    expect(formatNumber(Number.NaN)).toBe('0')
    expect(formatNumber(Number.POSITIVE_INFINITY)).toBe('0')
  })
})

describe('formatDate', () => {
  it('reads a stored date in UTC, so it never slips a month', () => {
    // The bug this guards: new Date('2021-03-01') is UTC midnight and renders
    // as FEB west of Greenwich.
    expect(formatDate('2021-03-01')).toBe('Mar 1, 2021')
    expect(formatDate('2021-12-31')).toBe('Dec 31, 2021')
  })

  it('takes the date part of a full timestamp', () => {
    expect(formatDate('2021-03-01T23:30:00.000Z')).toBe('Mar 1, 2021')
  })

  it('passes through something unparseable and handles empty input', () => {
    expect(formatDate('not a date')).toBe('not a date')
    expect(formatDate(null)).toBe('')
    expect(formatDate('')).toBe('')
  })
})

describe('formatDateTime', () => {
  it('formats an instant and honours an explicit timezone', () => {
    // ICU prints "Mar 1, 2021 at 12:30 PM" in some versions and a comma in
    // others; the time is the part that proves the zone was applied.
    expect(formatDateTime('2021-03-01T12:30:00.000Z', 'UTC')).toContain('Mar 1, 2021')
    expect(formatDateTime('2021-03-01T12:30:00.000Z', 'UTC')).toContain('12:30')
    expect(formatDateTime('2021-03-01T12:30:00.000Z', 'Asia/Kolkata')).toContain('6:00')
  })

  it('falls back to local time for an unknown zone instead of throwing', () => {
    expect(formatDateTime('2021-03-01T12:30:00.000Z', 'Mars/Olympus')).toMatch(/Mar 1, 2021/)
  })

  it('returns empty for empty or invalid input', () => {
    expect(formatDateTime(null)).toBe('')
    expect(formatDateTime('nope')).toBe('')
  })
})
