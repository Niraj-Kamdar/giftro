import path from 'node:path'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers'

// Read the real migration files so schema tests run against exactly what ships.
const migrations = await readD1Migrations(path.join(import.meta.dirname, 'migrations'))

export default defineConfig({
  test: {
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
              d1Databases: ['DB'],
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
