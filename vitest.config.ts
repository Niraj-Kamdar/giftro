import path from 'node:path'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers'

// Read the real migration files so schema tests run against exactly what ships.
const migrations = await readD1Migrations(path.join(import.meta.dirname, 'migrations'))

export default defineConfig({
  test: {
    // Coverage is opt-in (`vitest run --coverage`). Istanbul rather than v8:
    // v8 coverage needs the Node inspector, which workerd does not implement,
    // so the integration project could not be measured at all.
    //
    // Thresholds are NOT here. Vitest 4 accepts `coverage` on a project but
    // applies its thresholds to the merged run, which makes a per-project
    // number meaningless (the lowest one governs everything). They live in
    // test/coverage-thresholds.json and are enforced one project at a time by
    // `bun test/coverage-check.mjs`, which CI runs.
    coverage: {
      provider: 'istanbul',
      reporter: ['text-summary'],
    },
    projects: [
      // Pure logic. No DOM, no runtime — just functions.
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['test/unit/**/*.test.ts'],
        },
      },

      // Schema and queries against real workerd + real D1, isolated per test.
      {
        plugins: [
          // Bindings are declared inline rather than read from wrangler.jsonc:
          // these tests exercise the schema, so they should not need the Astro
          // worker entry to load. Endpoint tests get their own project later.
          cloudflareTest({
            miniflare: {
              compatibilityDate: '2026-08-01',
              compatibilityFlags: ['nodejs_compat'],
              // DB is migrated by the setup file. DB_INCREMENTAL starts empty
              // and is used by test/integration/migrations.test.ts to prove an
              // existing database converges with a fresh one.
              d1Databases: ['DB', 'DB_INCREMENTAL'],
              // The upload tests put real bytes into R2 through the same
              // binding the Worker uses; miniflare emulates the bucket.
              r2Buckets: ['MEDIA'],
              bindings: { TEST_MIGRATIONS: migrations },
            },
          }),
        ],
        test: {
          name: 'integration',
          include: ['test/integration/**/*.test.ts'],
          setupFiles: ['./test/setup/d1-migrations.ts'],
        },
      },

      // Components are tested next to the component they render.
      {
        plugins: [react()],
        test: {
          name: 'component',
          environment: 'jsdom',
          setupFiles: ['./test/setup/jsdom.ts'],
          include: ['src/**/*.test.tsx'],
        },
      },

      // The standalone SDK package. It has no Worker or DOM dependency, so a
      // plain node project is enough; its own vitest.config.ts runs the same
      // files when you are inside packages/sdk.
      {
        test: {
          name: 'sdk',
          environment: 'node',
          include: ['packages/sdk/test/**/*.test.ts'],
        },
      },
    ],
  },
})
