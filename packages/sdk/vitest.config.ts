import { defineConfig } from 'vitest/config'

// Standalone so `bun run test` inside this package runs only the SDK suite.
// The root vitest config also includes these tests, so CI covers them with
// everything else.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
})
