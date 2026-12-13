// The happy path a person actually walks: land, look at a sheet, edit who you
// are, post a quest, see it on the sheet, share it.
//
// The profile is the one `scripts/seed.sql` creates; the browser is signed in
// as its owner with a forged dev session (see support.ts), because a headless
// browser has no wallet to connect.

import { expect, test } from '@playwright/test'
import { DEMO_HANDLE, signIn } from './support'

// Unique per run so a second run does not pass on the first run's leftovers.
const RUN = Date.now().toString(36).toUpperCase()
const NAME = `DEMO DEV ${RUN}`
const QUEST = `E2E QUEST ${RUN}`

test('edit identity, add a quest, see it on the sheet, open the share menu', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL!)

  // 1. The landing page loads and offers the claim bar.
  await page.goto('/')
  await expect(page.getByLabel('Choose your handle')).toBeVisible()

  // 2. The seeded sheet renders server-side, before any island hydrates.
  await page.goto(`/${DEMO_HANDLE}`)
  await expect(page.getByText(`SHEET · ${DEMO_HANDLE.toUpperCase()}`)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'GIFTRO', exact: true })).toBeVisible()

  // 3. Edit identity. The editor is client:only, so everything below waits on
  //    the wallet provider booting and the session check resolving.
  await page.goto(`/${DEMO_HANDLE}/edit`)
  await expect(page.getByRole('heading', { name: 'IDENTITY' })).toBeVisible()
  await page.getByPlaceholder('NIRAJ KAMDAR').fill(NAME)
  await page.getByRole('button', { name: 'SAVE' }).click()
  await expect(page.getByText('saved', { exact: true })).toBeVisible()

  // 4. Add a quest under the QUESTS tab.
  await page.getByRole('button', { name: /QUESTS/ }).click()
  await page.getByRole('button', { name: 'ADD QUEST' }).click()
  await page.getByPlaceholder('GIFTRO').fill(QUEST)
  await page.getByRole('button', { name: 'ADD QUEST' }).click()
  await expect(page.getByText(QUEST, { exact: true })).toBeVisible()

  // 5. Back on the sheet: the saved identity and the pinned quest are rendered.
  await page.goto(`/${DEMO_HANDLE}`)
  // `.glitch` is the sheet's own h1; the Astro dev toolbar injects h1s of its
  // own into the page, so a bare `h1` is not unique.
  await expect(page.locator('h1.glitch')).toContainText(NAME)
  await expect(page.getByText(QUEST, { exact: true })).toBeVisible()

  // 6. Share menu opens with the link and the X intent.
  await page.getByRole('button', { name: /share sheet/i }).click()
  await expect(page.getByRole('menu')).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /copy link/i })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /share on x/i })).toBeVisible()
})
