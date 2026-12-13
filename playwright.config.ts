import { defineConfig, devices } from '@playwright/test'

// E2E runs against a real Astro dev server on a port of its own so it cannot
// fight the dev server you have open on 4321. Its D1 is a throwaway miniflare
// state directory, not the one `bun run dev` uses — see e2e/server.ts.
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
    // The script migrates and seeds an isolated state directory and only then
    // starts the dev server pointed at it, so the specs edit demo rows that
    // exist and the developer's own database is never opened.
    command: 'bun e2e/server.ts',
    url: `http://localhost:${PORT}`,
    // Never adopt a server that happens to be listening: it could be the normal
    // dev server, whose D1 is exactly the one e2e must not write to.
    reuseExistingServer: false,
    timeout: 180_000,
    // Ask first, so e2e/server.ts gets to delete its state directory. Without
    // this Playwright skips the graceful attempt and SIGKILLs the process
    // group, which cannot clean up after itself.
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
  },
})
