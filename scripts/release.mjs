#!/usr/bin/env bun
// X-165: one release command, with the checks a deploy actually needs.
//
//   bun run release                 build, dry-run, deploy, post-deploy smoke
//   bun run release --dry-run       build + wrangler dry-run; deploys nothing
//   bun run release --smoke-only    only probe the deployed site
//   bun run release --skip-smoke    deploy without the probes
//   bun run release --url <origin>  probe somewhere other than giftro.fun
//
// The order is the point:
//
//   1. a dirty tree refuses a real deploy -- what you deployed would not be
//      what the commit says it is, and `git status` is the only cheap proof;
//   2. the build runs first because the adapter compiles wrangler.jsonc into
//      dist/server/wrangler.json. Deploying without it ships the previous
//      config, and `wrangler deploy --dry-run` cannot see that mistake;
//   3. a dry-run bundle catches a broken import or an over-size Worker before
//      anything is uploaded;
//   4. only then deploy, and probe the four surfaces the uptime workflow also
//      probes -- a deploy that returns 0 but serves a 500 is not a success.
//
// `--dry-run` deliberately skips the dirty-tree refusal: it uploads nothing,
// and that is exactly the mode you run before committing.

import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
const DEFAULT_URL = 'https://giftro.fun'

const argv = process.argv.slice(2)
const flag = (name) => argv.includes(name)
const option = (name, fallback) => {
  const index = argv.indexOf(name)
  return index === -1 ? fallback : (argv[index + 1] ?? fallback)
}

const dryRun = flag('--dry-run')
const smokeOnly = flag('--smoke-only')
const skipSmoke = flag('--skip-smoke')
const baseUrl = option('--url', DEFAULT_URL).replace(/\/$/, '')

const BIN =
  process.platform === 'win32' ? { bun: 'bun.exe', bunx: 'bunx.cmd' } : { bun: 'bun', bunx: 'bunx' }

function fail(message) {
  console.error(`release: ${message}`)
  process.exit(1)
}

function run(command, args) {
  console.log(`\n$ ${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit' })
  if (result.error) fail(`${command} could not run: ${result.error.message}`)
  if ((result.status ?? 1) !== 0) fail(`${command} ${args.join(' ')} exited ${result.status}`)
}

function git(args) {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' })
  if (result.error) fail(`git could not run: ${result.error.message}`)
  if ((result.status ?? 1) !== 0) fail(`git ${args.join(' ')} failed: ${result.stderr.trim()}`)
  return result.stdout.trim()
}

/* ── Post-deploy smoke ────────────────────────────────────────────────── */

/**
 * The same surfaces .github/workflows/uptime.yml probes, with the same
 * expected statuses. 401 on the session read is healthy: it proves the API is
 * up and the gate works.
 */
const PROBES = [
  { name: 'landing', path: '/', expected: 200 },
  { name: 'search', path: '/api/search?q=giftro', expected: 200 },
  { name: 'session (unauthenticated)', path: '/api/auth/session', expected: 401 },
  { name: 'mint quote', path: '/api/mint/quote', expected: 200 },
]

async function smoke(origin) {
  console.log(`\nSmoke: ${origin}`)
  const failures = []

  for (const probe of PROBES) {
    const url = `${origin}${probe.path}`
    const started = Date.now()
    try {
      const response = await fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(20_000),
      })
      const seconds = ((Date.now() - started) / 1000).toFixed(2)
      if (response.status === probe.expected) {
        console.log(`  ok   ${probe.name} (${response.status}, ${seconds}s)`)
      } else {
        console.error(
          `  FAIL ${probe.name}: expected ${probe.expected}, got ${response.status} (${seconds}s)`,
        )
        failures.push(probe.name)
      }
    } catch (error) {
      console.error(`  FAIL ${probe.name}: ${error?.name ?? 'network error'}`)
      failures.push(probe.name)
    }
  }

  if (failures.length > 0) fail(`${failures.length} probe(s) failed: ${failures.join(', ')}`)
  console.log('Smoke: all probes answered as expected.')
}

/* ── Main ────────────────────────────────────────────────────────────── */

if (smokeOnly) {
  await smoke(baseUrl)
  process.exit(0)
}

const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'])

if (!dryRun) {
  const dirty = git(['status', '--porcelain'])
  if (dirty) {
    console.error('release: refusing to deploy a dirty tree. Commit or stash first:')
    for (const line of dirty.split('\n')) console.error(`  ${line}`)
    process.exit(1)
  }
} else {
  const dirty = git(['status', '--porcelain'])
  if (dirty) console.log('release: dry run on a dirty tree (nothing will be uploaded).')
}

console.log(`release: branch ${branch}, target ${baseUrl}${dryRun ? ' (dry run)' : ''}`)

// 1. The build is not optional: it is what compiles wrangler.jsonc into the
//    deployed config.
run(BIN.bun, ['run', 'build'])

// 2. Bundle without uploading. This is the last gate that needs no account.
run(BIN.bunx, ['wrangler', 'deploy', '--dry-run'])

if (dryRun) {
  console.log('\nrelease: dry run complete. Nothing was deployed and no smoke was run.')
  process.exit(0)
}

// 3. Deploy.
run(BIN.bunx, ['wrangler', 'deploy'])

// 4. Prove it is actually serving.
if (!skipSmoke) await smoke(baseUrl)

console.log('\nrelease: done.')
