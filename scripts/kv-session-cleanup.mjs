#!/usr/bin/env bun
// X-163: KV session-store hygiene.
//
// The SESSION namespace holds Astro's session records plus our own keys:
// revocation markers, the per-wallet session index and rate-limit counters.
// Every writer sets `expirationTtl`, so KV itself is the cleanup policy --
// there is nothing to sweep, and a sweep would be a second, worse policy.
//
// What can go wrong is a key written WITHOUT a TTL: it would live forever. This
// audits for exactly that and prints the delete command for each one. It never
// deletes anything itself -- a revocation key without a TTL is still a valid
// revocation, and removing it would silently un-revoke a session.
//
//   bun scripts/kv-session-cleanup.mjs               audit production
//   bun scripts/kv-session-cleanup.mjs --local       audit this machine's KV
//   bun scripts/kv-session-cleanup.mjs --prefix rate-limit --remote
//   bun scripts/kv-session-cleanup.mjs --check       exit 1 if anything is wrong
//   bun scripts/kv-session-cleanup.mjs --json        machine-readable report
//
// Listing is read-only. Needs the same authenticated wrangler session a deploy
// uses for --remote.

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseJsonc } from './lib/jsonc.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'wrangler-dist', 'cli.js')

const args = process.argv.slice(2)
const has = (flag) => args.includes(flag)
const valueOf = (flag) => {
  const index = args.indexOf(flag)
  return index === -1 ? undefined : args[index + 1]
}

if (has('--help') || has('-h')) {
  console.log(`Usage: bun scripts/kv-session-cleanup.mjs [options]

  --local              audit local miniflare KV instead of production
  --prefix <prefix>    only list keys under one prefix
  --namespace-id <id>  override the SESSION namespace id from wrangler.jsonc
  --check              exit 1 if any key has no expiration (or a stale one)
  --json               machine-readable report
  -h, --help`)
  process.exit(0)
}

const local = has('--local')
const target = local ? '--local' : '--remote'
const prefix = valueOf('--prefix')

function sessionNamespaceId() {
  const override = valueOf('--namespace-id')
  if (override) return override

  const config = parseJsonc(readFileSync(join(ROOT, 'wrangler.jsonc'), 'utf8'))
  const session = (config.kv_namespaces ?? []).find((entry) => entry.binding === 'SESSION')
  if (!session?.id) {
    console.error('kv-session-cleanup: no SESSION kv_namespace id in wrangler.jsonc')
    process.exit(1)
  }
  return session.id
}

const namespaceId = sessionNamespaceId()

const wranglerArgs = ['kv', 'key', 'list', '--namespace-id', namespaceId, target]
if (prefix) wranglerArgs.push('--prefix', prefix)

const result = spawnSync(process.execPath, ['--no-warnings', WRANGLER, ...wranglerArgs], {
  cwd: ROOT,
  encoding: 'utf8',
})

if (result.error) throw result.error
if (result.status !== 0) {
  console.error(result.stderr.trim() || `wrangler exited with ${result.status}`)
  process.exit(result.status ?? 1)
}

const start = result.stdout.indexOf('[')
const end = result.stdout.lastIndexOf(']')
if (start === -1 || end === -1) {
  console.error('kv-session-cleanup: could not read wrangler JSON output')
  process.exit(1)
}

/** `wrangler kv key list` returns [{ name, expiration?, metadata? }, ...]. */
const keys = JSON.parse(result.stdout.slice(start, end + 1))

/** The prefixes this codebase writes. Anything else is reported, not assumed. */
const KNOWN = [
  'auth-session-revoked:',
  'auth-session-revoked-before:',
  'auth-sessions:',
  'rate-limit',
]

const groupOf = (name) => KNOWN.find((known) => name.startsWith(known)) ?? 'other'

/**
 * A rate-limit key embeds the client's address, and that is deliberately never
 * logged (see src/lib/security/rateLimit.ts). Redact it here too: an audit that
 * prints IPs into terminal scrollback or CI logs is a leak, not a cleanup.
 */
const displayName = (name) =>
  name.startsWith('rate-limit:') ? 'rate-limit:… (client key redacted)' : name

const now = Math.floor(Date.now() / 1000)
const report = {
  namespaceId,
  target: local ? 'local' : 'remote',
  prefix: prefix ?? null,
  total: keys.length,
  groups: {},
  noExpiration: [],
  expired: [],
}

const orphans = []

for (const key of keys) {
  const group = groupOf(key.name)
  report.groups[group] ??= { total: 0, noExpiration: 0 }
  report.groups[group].total += 1

  if (!key.expiration) {
    report.groups[group].noExpiration += 1
    orphans.push(key.name)
    report.noExpiration.push(displayName(key.name))
  } else if (key.expiration <= now) {
    // KV hides expired keys on its own; seeing one means it is about to go.
    report.expired.push(displayName(key.name))
  }
}

if (has('--json')) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(
    `KV ${report.target} namespace ${namespaceId}${prefix ? ` (prefix ${prefix})` : ''}: ${report.total} key(s)`,
  )
  console.log('')
  console.log('| group | keys | no expiration |')
  console.log('| --- | --- | --- |')
  for (const [group, counts] of Object.entries(report.groups).sort()) {
    console.log(`| ${group} | ${counts.total} | ${counts.noExpiration} |`)
  }

  if (orphans.length > 0) {
    console.log('')
    console.log('Keys WITHOUT an expiration -- review, then delete by hand:')
    for (const name of orphans.slice(0, 20)) {
      console.log(`  ${displayName(name)}`)
      if (name.startsWith('rate-limit:')) {
        console.log(
          '    not printed: the key contains a client IP. Delete it from the KV dashboard.',
        )
      } else {
        console.log(
          `    bunx wrangler kv key delete "${name}" --namespace-id ${namespaceId} ${target}`,
        )
      }
    }
    if (orphans.length > 20) {
      console.log(`  ... and ${orphans.length - 20} more`)
    }
  }

  if (report.expired.length > 0) {
    console.log('')
    console.log(
      `${report.expired.length} key(s) past their expiration, waiting on KV to remove them.`,
    )
  }

  if (report.noExpiration.length === 0) {
    console.log('')
    console.log('Every key has an expiration; nothing to clean up.')
  }
}

if (has('--check') && (report.noExpiration.length > 0 || report.expired.length > 0)) {
  process.exit(1)
}
