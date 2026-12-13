/**
 * X-110, the pixel half: real screenshots of every sheet theme.
 *
 * The component-side snapshot (`src/components/sheet/themes.test.tsx`) pins the
 * token contract, but jsdom cannot paint, so it cannot catch a colour that
 * reads correctly in the DOM and looks wrong on screen. This is where an
 * actual browser diff belongs -- Playwright is already in the repo, so no new
 * tool is involved.
 *
 * It is **opt-in**, for two honest reasons:
 *
 *   - screenshot baselines are platform- and font-dependent, so committing them
 *     from one machine makes CI red everywhere else;
 *   - it writes to the seeded local database (each theme is saved through the
 *     real editor), which the rest of the e2e suite already accepts but should
 *     not happen on every ordinary run.
 *
 * Run it:
 *
 *   VISUAL=1 bun run test:e2e -- visual
 *   VISUAL=1 bun run test:e2e -- visual --update-snapshots   # regenerate
 *
 * The baselines land beside this file under `visual.spec.ts-snapshots/`. Review
 * an updated baseline like a code diff: a changed pixel is the point.
 */

import { expect, test } from '@playwright/test'
import { SHEET_THEMES } from '../src/lib/sheet/appearance'
import { DEMO_HANDLE, signIn } from './support'

const runVisual = process.env.VISUAL === '1'

// Each theme rewrites the same seeded profile, so they cannot run at once.
test.describe.configure({ mode: 'serial' })

test.describe('sheet theme screenshots', () => {
  test.skip(
    !runVisual,
    'opt-in: set VISUAL=1, then generate baselines with --update-snapshots',
  )

  for (const theme of SHEET_THEMES) {
    test(theme.id, async ({ page, context, baseURL }) => {
      await signIn(context, baseURL!)
      await page.goto(`/${DEMO_HANDLE}/edit`)

      // The real flow: pick the theme in the editor, save it, look at the sheet.
      await page.getByRole('button', { name: /APPEARANCE/ }).click()
      await page.getByRole('button', { name: new RegExp(theme.label) }).click()
      await page.getByRole('button', { name: 'SAVE' }).click()
      await expect(page.getByText('saved', { exact: true })).toBeVisible()

      await page.goto(`/${DEMO_HANDLE}`)
      const surface = page.locator('.sheet-surface')
      await expect(surface).toHaveAttribute('data-sheet-theme', theme.id)

      await expect(surface).toHaveScreenshot(`sheet-${theme.id}.png`, {
        // The banner is a canvas animation: its pixels are a clock, not a
        // theme. Everything that *is* the theme is static CSS.
        mask: [page.locator('canvas')],
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixelRatio: 0.01,
      })
    })
  }
})
