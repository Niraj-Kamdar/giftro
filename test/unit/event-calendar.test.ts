/**
 * The .ics export: the three RFC 5545 details that actually break clients
 * (CRLF, escaping, folding) plus the UTC timestamps.
 */

import { describe, expect, it } from 'vitest'
import {
  buildEventCalendar,
  compactUtc,
  escapeIcsText,
  foldIcsLine,
  type CalendarEvent,
} from '../../src/lib/event/calendar'

const EVENT: CalendarEvent = {
  id: '1c9f6a7e-0000-4000-8000-000000000001',
  title: 'AMA: what, why?',
  description: 'Line one\nLine two; with, punctuation \\ backslash',
  startsAt: '2026-12-20T18:00:00.000Z',
  endsAt: '2026-12-20T20:00:00.000Z',
  location: 'Bangkok, TH',
  url: null,
  status: 'SCHEDULED',
  createdAt: '2026-12-01T09:30:00.000Z',
}

const ORG = { handle: 'superteam-th', displayName: 'Superteam Thailand' }

const physicalLines = (ics: string) => ics.split('\r\n').filter((line) => line.length > 0)

describe('buildEventCalendar', () => {
  it('is a complete VCALENDAR with CRLF endings only', () => {
    const ics = buildEventCalendar(EVENT, ORG)

    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true)
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
    expect(ics).toContain('VERSION:2.0')
    expect(ics).toContain('BEGIN:VEVENT')
    expect(ics).toContain('END:VEVENT')
    // No bare LF survived anywhere.
    expect(ics.replace(/\r\n/g, '')).not.toContain('\n')
  })

  it('writes UTC instants', () => {
    const ics = buildEventCalendar(EVENT, ORG)
    expect(ics).toContain('DTSTART:20261220T180000Z')
    expect(ics).toContain('DTEND:20261220T200000Z')
    expect(ics).toContain('DTSTAMP:20261201T093000Z')
  })

  it('escapes text properties', () => {
    const ics = buildEventCalendar(EVENT, ORG)
    expect(ics).toContain('SUMMARY:AMA: what\\, why?')
    expect(ics).toContain('LOCATION:Bangkok\\, TH')
    // The newline became a literal \n, not a line break in the file.
    expect(ics).toContain('Line one\\nLine two\\; with\\, punctuation \\\\ backslash')
  })

  it('defaults the end to two hours after the start', () => {
    const ics = buildEventCalendar({ ...EVENT, endsAt: null }, ORG)
    expect(ics).toContain('DTSTART:20261220T180000Z')
    expect(ics).toContain('DTEND:20261220T200000Z')
  })

  it('points at the Giftro page when there is no external url, and at the url when there is', () => {
    expect(buildEventCalendar(EVENT, ORG, 'https://giftro.fun')).toContain(
      `URL:https://giftro.fun/events/${EVENT.id}`,
    )
    expect(
      buildEventCalendar({ ...EVENT, url: 'https://lu.ma/devcon' }, ORG, 'https://giftro.fun'),
    ).toContain('URL:https://lu.ma/devcon')
  })

  it('marks a cancelled event as cancelled', () => {
    expect(buildEventCalendar({ ...EVENT, status: 'CANCELLED' }, ORG)).toContain('STATUS:CANCELLED')
    expect(buildEventCalendar(EVENT, ORG)).toContain('STATUS:CONFIRMED')
  })

  it('folds every physical line to 75 octets or fewer', () => {
    const ics = buildEventCalendar(
      { ...EVENT, description: 'x'.repeat(400) + ' é '.repeat(40) },
      ORG,
    )
    const encoder = new TextEncoder()
    for (const line of physicalLines(ics)) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75)
    }
  })
})

describe('compactUtc', () => {
  it('drops the separators and milliseconds', () => {
    expect(compactUtc('2026-12-20T18:00:00.123Z')).toBe('20261220T180000Z')
  })
})

describe('escapeIcsText', () => {
  it('escapes the four structural characters', () => {
    expect(escapeIcsText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne')
  })
})

describe('foldIcsLine', () => {
  it('leaves a short line alone', () => {
    expect(foldIcsLine('SUMMARY:short')).toBe('SUMMARY:short')
  })

  it('never splits a multi-byte character across a fold', () => {
    const line = `DESCRIPTION:${'é'.repeat(60)}`
    const folded = foldIcsLine(line)
    expect(folded).toContain('\r\n ')

    const encoder = new TextEncoder()
    for (const part of folded.split('\r\n')) {
      expect(encoder.encode(part).length).toBeLessThanOrEqual(75)
    }

    // Unfolding (drop CRLF + one leading space) restores the input exactly.
    expect(folded.replace(/\r\n /g, '')).toBe(line)
  })
})
