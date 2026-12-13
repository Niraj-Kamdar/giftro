import { describe, expect, it } from 'vitest'
import {
  appearanceForSave,
  appearanceVars,
  DEFAULT_APPEARANCE,
  PANEL_ORDER,
  panelOrder,
  resolveAppearance,
  SHEET_THEMES,
  sheetTheme,
  THEME_IDS,
  type Appearance,
  type LayoutId,
  type ThemeId,
} from '../../src/lib/sheet/appearance'

const AVATAR = '/media/profiles/niraj/avatar-0123456789abcdef0123456789abcdef.png'

describe('resolveAppearance', () => {
  it('falls back to the stock sheet when the column is empty', () => {
    expect(resolveAppearance(null)).toEqual(DEFAULT_APPEARANCE)
    expect(resolveAppearance(undefined)).toEqual(DEFAULT_APPEARANCE)
  })

  it('does not trust a non-object', () => {
    // The column is opaque JSON, so these are all reachable without a bug.
    for (const stored of ['a string', 42, [], true]) {
      expect(resolveAppearance(stored)).toEqual(DEFAULT_APPEARANCE)
    }
  })

  it('keeps what a stored appearance legitimately sets', () => {
    const appearance = resolveAppearance({
      theme: 'violet',
      accent: '#FF00AA',
      layout: 'showcase',
      typography: 'large',
      avatarUrl: AVATAR,
    })

    expect(appearance).toEqual({
      theme: 'violet',
      accent: '#ff00aa',
      layout: 'showcase',
      typography: 'large',
      avatarUrl: AVATAR,
    })
  })

  it('drops a theme it does not know', () => {
    // A theme removed in a later release must not leave a sheet unstyled.
    expect(resolveAppearance({ theme: 'neon' }).theme).toBe(DEFAULT_APPEARANCE.theme)
    expect(resolveAppearance({ theme: 7 }).theme).toBe(DEFAULT_APPEARANCE.theme)
  })

  it('drops a layout or type scale outside the fixed sets', () => {
    const appearance = resolveAppearance({ layout: 'masonry', typography: 'huge' })

    expect(appearance.layout).toBe(DEFAULT_APPEARANCE.layout)
    expect(appearance.typography).toBe(DEFAULT_APPEARANCE.typography)
  })

  it('accepts only a six-digit hex accent', () => {
    // These reach CSS custom properties, where an invalid value silently
    // unsets everything that reads it.
    for (const accent of ['red', '#fff', '#00f5d', 'url(x)', 42, null]) {
      expect(resolveAppearance({ accent }).accent).toBeNull()
    }
    expect(resolveAppearance({ accent: '#00f5d4' }).accent).toBe('#00f5d4')
  })

  it('accepts our media path or an http(s) avatar, and nothing else', () => {
    expect(resolveAppearance({ avatarUrl: AVATAR }).avatarUrl).toBe(AVATAR)
    expect(resolveAppearance({ avatarUrl: 'https://cdn.example/x.png' }).avatarUrl).toBe(
      'https://cdn.example/x.png',
    )

    for (const avatarUrl of ['javascript:alert(1)', 'data:image/png;base64,xx', 'media/x.png', 42]) {
      expect(resolveAppearance({ avatarUrl }).avatarUrl).toBeNull()
    }
  })

  it('caps the avatar URL rather than storing a novel', () => {
    const long = `https://example.com/${'a'.repeat(600)}`
    expect(resolveAppearance({ avatarUrl: long }).avatarUrl).toBeNull()
  })
})

describe('appearanceForSave', () => {
  const appearance = (overrides: Partial<Appearance> = {}): Appearance => ({
    ...DEFAULT_APPEARANCE,
    ...overrides,
  })

  it('stores nothing for an all-default sheet', () => {
    // NULL is what every row had before the column existed, and {} means the
    // same thing, so there is no reason to grow a JSON blob for it.
    expect(appearanceForSave(appearance())).toBeNull()
  })

  it('stores only what differs from the defaults', () => {
    expect(appearanceForSave(appearance({ theme: 'mono' }))).toEqual({ theme: 'mono' })
    expect(appearanceForSave(appearance({ avatarUrl: AVATAR }))).toEqual({ avatarUrl: AVATAR })
  })

  it('drops invalid values instead of persisting them', () => {
    expect(appearanceForSave(appearance({ accent: 'not-a-colour' }))).toBeNull()
  })

  it('round-trips through the reader', () => {
    const draft = appearance({
      theme: 'ember',
      accent: '#abcdef',
      layout: 'compact',
      typography: 'compact',
      avatarUrl: AVATAR,
    })

    expect(resolveAppearance(appearanceForSave(draft))).toEqual(draft)
  })
})

describe('panelOrder', () => {
  it('every layout lists every panel exactly once', () => {
    const all = PANEL_ORDER.standard

    for (const layout of Object.keys(PANEL_ORDER) as LayoutId[]) {
      const order = panelOrder(layout)
      expect(new Set(order)).toEqual(new Set(all))
      expect(order).toHaveLength(all.length)
    }
  })

  it('re-arranges rather than inventing panels', () => {
    expect(panelOrder('standard')).not.toEqual(panelOrder('compact'))
    expect(panelOrder('showcase').indexOf('quests')).toBeLessThan(
      panelOrder('standard').indexOf('quests'),
    )
  })

  it('falls back to standard for a layout it does not know', () => {
    expect(panelOrder('masonry' as LayoutId)).toEqual(PANEL_ORDER.standard)
  })
})

describe('themes', () => {
  it('has a small set with unique ids, the default among them', () => {
    expect(SHEET_THEMES.length).toBeGreaterThanOrEqual(3)
    expect(SHEET_THEMES.length).toBeLessThanOrEqual(5)
    expect(new Set(THEME_IDS).size).toBe(THEME_IDS.length)
    expect(THEME_IDS).toContain(DEFAULT_APPEARANCE.theme)
  })

  it('resolves an id it no longer has to the default theme', () => {
    expect(sheetTheme('gone' as ThemeId).id).toBe(SHEET_THEMES[0].id)
  })

  it('gives every theme a full accent set', () => {
    for (const theme of SHEET_THEMES) {
      expect(Object.keys(theme.accents).sort()).toEqual(
        ['aqua', 'banana', 'lavender', 'pink', 'sky', 'steel'].sort(),
      )
    }
  })
})

describe('appearanceVars', () => {
  it('paints the accent variables from the chosen theme', () => {
    const vars = appearanceVars({
      ...DEFAULT_APPEARANCE,
      theme: 'mono',
    })
    const mono = sheetTheme('mono')

    expect(vars['--color-aqua-500']).toBe(mono.accents.aqua)
    expect(vars['--color-lavender-500']).toBe(mono.accents.lavender)
    expect(vars['--sheet-backdrop']).toBe(mono.backdrop)
  })

  it('lets a custom accent override the theme primary only', () => {
    const vars = appearanceVars({ ...DEFAULT_APPEARANCE, accent: '#123456' })

    expect(vars['--color-aqua-500']).toBe('#123456')
    expect(vars['--sheet-accent']).toBe('#123456')
    expect(vars['--color-lavender-500']).toBe(sheetTheme('terminal').accents.lavender)
  })

  it('turns the type scale into a zoom', () => {
    const zoom = (typography: Appearance['typography']) =>
      appearanceVars({ ...DEFAULT_APPEARANCE, typography })['--sheet-zoom']

    expect(Number(zoom('compact'))).toBeLessThan(Number(zoom('normal')))
    expect(Number(zoom('large'))).toBeGreaterThan(Number(zoom('normal')))
  })
})
