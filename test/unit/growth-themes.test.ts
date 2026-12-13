/**
 * F-107: the theme picker's model, plus the one thing a unit test can pin
 * about the schema gate: the premium ids in 0026 are the ids appearance.ts
 * marks premium. SQL cannot import the module, so this is the seam that stops
 * the two lists drifting silently.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  PREMIUM_THEME_IDS,
  SHEET_THEMES,
  themePriceCents,
} from '../../src/lib/sheet/appearance'
import { canUseTheme, themeOptions, type ThemeOwnership } from '../../src/lib/growth/themes'

const owned = (themeId: string, status: ThemeOwnership['status'] = 'OWNED'): ThemeOwnership => ({
  themeId,
  status,
  priceCents: 300,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
  paidAt: status === 'OWNED' ? '2026-01-01' : null,
})

describe('theme catalog', () => {
  it('lists every theme, locking only the unowned premium ones', () => {
    const options = themeOptions([])
    expect(options).toHaveLength(SHEET_THEMES.length)
    for (const option of options) {
      expect(option.status).toBe(option.premium ? 'LOCKED' : 'FREE')
    }
  })

  it('never hides a theme somebody owns', () => {
    const premium = PREMIUM_THEME_IDS[0]
    const options = themeOptions([owned(premium)])
    const entry = options.find((option) => option.id === premium)
    expect(entry).toBeDefined()
    expect(entry?.status).toBe('OWNED')
    expect(canUseTheme(premium, [owned(premium)])).toBe(true)
  })

  it('shows a pending purchase as pending, not as owned', () => {
    const premium = PREMIUM_THEME_IDS[0]
    const pending = [owned(premium, 'PENDING_PAYMENT')]
    expect(themeOptions(pending).find((option) => option.id === premium)?.status).toBe(
      'PENDING_PAYMENT',
    )
    expect(canUseTheme(premium, pending)).toBe(false)
  })

  it('lets a free theme through with no ownership at all', () => {
    const free = SHEET_THEMES.find((theme) => !theme.premium)!
    expect(canUseTheme(free.id, [])).toBe(true)
    expect(themePriceCents(free.id)).toBeNull()
  })

  it('prices every premium theme', () => {
    expect(PREMIUM_THEME_IDS.length).toBeGreaterThan(0)
    for (const id of PREMIUM_THEME_IDS) {
      expect(themePriceCents(id)).toBeGreaterThan(0)
    }
  })
})

describe('0026 trigger vs appearance.ts', () => {
  it('spells out exactly the premium ids the module marks', () => {
    const sql = readFileSync(join(import.meta.dirname, '../../migrations/0026_growth.sql'), 'utf8')
    const gate = /json_extract\(NEW\.appearance, '\$\.theme'\) IN \(([^)]*)\)/.exec(sql)
    expect(gate).not.toBeNull()
    const ids = gate![1]
      .split(',')
      .map((part) => part.trim().replace(/^'|'$/g, ''))
      .filter(Boolean)
      .sort()
    expect(ids).toEqual([...PREMIUM_THEME_IDS].sort())
  })
})
