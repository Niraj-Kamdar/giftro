// The e2e dev server, on a miniflare state directory of its own.
//
// `bun run seed` writes to `.wrangler/state` by default — the same database
// `bun run dev` reads. Running the Playwright suite therefore used to add demo
// profiles (and edit them) inside the developer's local D1. This script instead
// creates a throwaway state directory, migrates and seeds *that*, and starts
// the Astro dev server with its miniflare persistence pointed there, so e2e
// can never touch local dev data. The directory is deleted when Playwright
// stops the process.
//
// It runs the dev server through Astro's programmatic API rather than the CLI
// because `persistState` is an adapter option: the CLI has no flag for it, and
// the adapter is configured in astro.config.mjs, which is product code.

import { spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { dev } from 'astro'
import cloudflare from '@astrojs/cloudflare'
import config from '../astro.config.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const port = Number(process.env.GIFTRO_E2E_PORT ?? 4322)
const state = await mkdtemp(path.join(tmpdir(), 'giftro-e2e-'))

// The local wrangler CLI, run with the runtime this script is already under
// (bun): the bin shim's `#!/usr/bin/env node` would need a node install, and
// the machine running the suite only guarantees bun.
const wrangler = path.join(root, 'node_modules', 'wrangler', 'wrangler-dist', 'cli.js')

function wranglerRun(args: string[]): void {
  const result = spawnSync(process.execPath, ['--no-warnings', wrangler, ...args], {
    cwd: root,
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`wrangler ${args.join(' ')} exited with ${result.status}`)
  }
}

// The same `--persist-to` base the adapter gets below: both resolve miniflare's
// storage under `<base>/v3`, so the server reads exactly the D1 seeded here.
try {
  wranglerRun(['d1', 'migrations', 'apply', 'giftro', '--local', '--persist-to', state])
  wranglerRun([
    'd1',
    'execute',
    'giftro',
    '--local',
    '--persist-to',
    state,
    '--file=scripts/seed.sql',
    '--yes',
  ])
} catch (error) {
  await rm(state, { recursive: true, force: true })
  throw error
}

// Playwright stops the web server with SIGTERM. Cleanup is synchronous and on
// `exit` so it also runs when the process is signalled or an error is thrown:
// an async handler could be interrupted before it finished deleting.
function cleanup(): void {
  rmSync(state, { recursive: true, force: true })
}

process.on('exit', cleanup)
process.on('SIGTERM', () => process.exit(0))
process.on('SIGINT', () => process.exit(0))

try {
  await dev({
    ...config,
    root,
    // The config is passed inline, so Astro must not load astro.config.mjs a
    // second time (the adapter below deliberately replaces the one it names).
    configFile: false,
    adapter: cloudflare({ persistState: { path: state } }),
    server: { ...config.server, port, host: '127.0.0.1' },
  })
} catch (error) {
  cleanup()
  throw error
}
