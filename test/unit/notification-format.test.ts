// The inbox's display helpers are pure, so they are tested without a DOM.

import { describe, expect, it } from 'vitest'
import { relativeTime, unreadLabel } from '../../src/lib/notification/format'

const NOW = Date.parse('2026-12-13T12:00:00.000Z')
const at = (iso: string) => relativeTime(iso, NOW)

describe('relativeTime', () => {
  it('reads a fresh timestamp as now', () => {
    expect(at('2026-12-13T11:59:30.000Z')).toBe('now')
    expect(at('2026-12-13T12:00:00.000Z')).toBe('now')
  })

  it('clamps a future timestamp instead of going negative', () => {
    expect(at('2026-12-13T12:05:00.000Z')).toBe('now')
  })

  it('steps through minutes, hours and days', () => {
    expect(at('2026-12-13T11:55:00.000Z')).toBe('5m')
    expect(at('2026-12-13T10:00:00.000Z')).toBe('2h')
    expect(at('2026-12-10T12:00:00.000Z')).toBe('3d')
  })

  it('falls back to the date after a week', () => {
    expect(at('2026-11-01T12:00:00.000Z')).toBe('2026-11-01')
  })

  it('renders nothing for a value that is not a date', () => {
    expect(at('not a date')).toBe('')
  })
})

describe('unreadLabel', () => {
  it('is absent at zero', () => {
    expect(unreadLabel(0)).toBeNull()
    expect(unreadLabel(-1)).toBeNull()
  })

  it('counts up to nine and caps after that', () => {
    expect(unreadLabel(1)).toBe('1')
    expect(unreadLabel(9)).toBe('9')
    expect(unreadLabel(10)).toBe('9+')
    expect(unreadLabel(120)).toBe('9+')
  })
})
