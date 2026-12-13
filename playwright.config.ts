import { defineConfig, devices } from '@playwright/test'

// E2E runs against a real Astro dev server over the local D1, on a port of its
// own so it cannot fight the dev server you have open on 4321.
const PORT = 4322

export default defineConfig({
  testDir: './e2e',
  // Traces and failure screenshots land inside e2e/, which has its own
  // .gitignore, rather than in a new root-level directory.
  outputDir: './e2e/test-results',
  // One worker: the suite writes to the one local D1 and asserts on what it
  // wrote, so two specs running at once would see each other's rows.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  timeout: 90_000,
  expect: { timeout: 15_000 },

  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    video: 'off',
  },

  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],

  webServer: {
    // Seeding first is the point of the config: the spec edits a profile that
    // already exists, so the database has to be migrated and seeded before the
    // server starts reading it. `bun run seed` is `--local` only, by design.
    command: `bun run seed && bun run dev -- --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    // Astro detects it is running under an agent and daemonises itself, which
    // looks like the server exiting immediately to Playwright's webServer.
    // Setting this is the documented way to force a foreground process.
    env: { ASTRO_DEV_BACKGROUND: '1' },
  },
})
