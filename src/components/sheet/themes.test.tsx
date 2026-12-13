/**
 * X-110: visual regression snapshots for the sheet themes.
 *
 * jsdom has no layout engine and no paint, so it cannot take a screenshot.
 * What it *can* pin is the contract a theme actually is: the surface's data
 * attributes and the CSS custom properties every panel reads. A snapshot per
 * theme therefore catches the realistic regression -- an accent key dropped,
 * a theme wired to the wrong token, a default changed -- without pretending
 * to be a pixel diff.
 *
 * The pixel-level half lives in `e2e/visual.spec.ts`, where a real browser is
 * available, and is opt-in because screenshot baselines are machine-specific.
 */

import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_APPEARANCE,
  SHEET_THEMES,
  type Appearance,
  type ThemeId,
} from '../../lib/sheet/appearance'
import { Shell } from './Shell'

afterEach(cleanup)

const appearance = (theme: ThemeId): Appearance => ({ ...DEFAULT_APPEARANCE, theme })

function renderSurface(theme: ThemeId) {
  return render(
    <Shell
      url="https://giftro.fun/demo-dev"
      level={3}
      railText="SHEET · DEMO-DEV"
      appearance={appearance(theme)}
      chrome={false}
    >
      <div>content</div>
    </Shell>,
  )
}

describe('sheet theme snapshots', () => {
  for (const theme of SHEET_THEMES) {
    it(`renders ${theme.id} with its own tokens`, () => {
      const { container } = renderSurface(theme.id)

      const surface = container.firstElementChild
      expect(surface?.getAttribute('data-sheet-theme')).toBe(theme.id)
      // The snapshot is the record: every `--color-*`, the backdrop, glow,
      // grid and zoom, plus the wrapper's attributes.
      expect(surface).toMatchSnapshot()
    })
  }

  it('paints every theme differently, so the snapshots are not all the same sheet', () => {
    const styles = SHEET_THEMES.map((theme) => {
      const { container, unmount } = renderSurface(theme.id)
      const style = container.firstElementChild?.getAttribute('style') ?? ''
      unmount()
      return style
    })

    expect(new Set(styles).size).toBe(SHEET_THEMES.length)
    for (const style of styles) expect(style).toContain('--sheet-backdrop')
  })
})
