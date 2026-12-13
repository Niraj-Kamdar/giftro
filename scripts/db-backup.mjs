#!/usr/bin/env bun
// A remote migration rewrites production in place, and D1 has no rollback:
// `migrations apply --remote` is not undone by deleting a row from the
// migrations table. This refuses to run one unless a recent export is sitting
// in backups/, so the irreversible step is taken from a known snapshot.
//
// Usage:
//   bun scripts/db-backup.mjs            export the remote database
//   bun scripts/db-backup.mjs --check    only check for a fresh export
//   bun scripts/db-backup.mjs --migrate  check, then apply remote migrations
//
// `bun run db:migrate:remote` is the last of those. Exports are production
// data and backups/ is gitignored; never commit one.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DATABASE = 'giftro'
export const BACKUP_DIR = 'backups'
export const MAX_BACKUP_AGE_MS = 24 * 60 * 60 * 1000

/** `giftro-2026-12-14T09-30-00-000Z.sql` — colons are not portable in names. */
export function backupFileName(date = new Date()) {
  return `giftro-${date.toISOString().replace(/[:.]/g, '-')}.sql`
}

/** Coarse and human: the exact millisecond never matters at this scale. */
export function formatAge(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`

  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`

  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h ${minutes % 60}m`

  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

/** The most recently modified `.sql` file in `dir`, or null. */
export function newestBackup(dir) {
  if (!existsSync(dir)) return null

  let newest = null
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.sql')) continue

    const path = join(dir, name)
    const stats = statSync(path)
    if (!stats.isFile()) continue

    if (!newest || stats.mtimeMs > newest.mtimeMs) {
      newest = { path, mtimeMs: stats.mtimeMs, size: stats.size }
    }
  }
  return newest
}

/**
 * Whether `dir` holds an export recent enough to migrate from. The newest
 * export decides: an old good one does not excuse a fresh empty one, because
 * the fresh one is what a failed export leaves behind.
 */
export function checkBackup({
  dir = BACKUP_DIR,
  now = Date.now(),
  maxAgeMs = MAX_BACKUP_AGE_MS,
} = {}) {
  const backup = newestBackup(dir)
  if (!backup) return { ok: false, reason: 'NO_BACKUP' }
  if (backup.size === 0) return { ok: false, reason: 'EMPTY_BACKUP', path: backup.path }

  const ageMs = now - backup.mtimeMs
  if (ageMs > maxAgeMs) return { ok: false, reason: 'STALE_BACKUP', path: backup.path, ageMs }

  return { ok: true, path: backup.path, ageMs }
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' })
  return result.status ?? 1
}

function takeBackup() {
  mkdirSync(BACKUP_DIR, { recursive: true })
  const output = join(BACKUP_DIR, backupFileName())

  console.log(`Exporting the remote D1 database into ${output} ...`)
  const status = run('bunx', [
    'wrangler',
    'd1',
    'export',
    DATABASE,
    '--remote',
    '--output',
    output,
    '--skip-confirmation',
  ])
  if (status !== 0) return status

  const size = existsSync(output) ? statSync(output).size : 0
  if (size === 0) {
    console.error(`The export wrote nothing to ${output}; treat it as failed.`)
    return 1
  }

  console.log(`Wrote ${size} bytes. Now: bun run db:migrate:remote`)
  return 0
}

function reportCheck() {
  const check = checkBackup()

  if (check.ok) {
    console.log(`Fresh D1 export: ${check.path} (${formatAge(check.ageMs)} old).`)
    return 0
  }

  if (check.reason === 'NO_BACKUP') {
    console.error(`No D1 export in ${BACKUP_DIR}/.`)
  } else if (check.reason === 'EMPTY_BACKUP') {
    console.error(`The newest D1 export is empty: ${check.path}`)
  } else {
    console.error(
      `The newest D1 export is too old: ${check.path} ` +
        `(${formatAge(check.ageMs)}, limit ${formatAge(MAX_BACKUP_AGE_MS)}).`,
    )
  }
  console.error('Take one first:  bun scripts/db-backup.mjs')
  console.error('Then retry:      bun run db:migrate:remote')
  return 1
}

export function main(argv = process.argv.slice(2)) {
  const known = new Set(['--check', '--migrate'])
  const unknown = argv.filter((arg) => !known.has(arg))
  if (unknown.length > 0) {
    console.error(`Unknown argument: ${unknown.join(', ')}`)
    console.error('Usage: bun scripts/db-backup.mjs [--check | --migrate]')
    return 2
  }

  if (argv.includes('--migrate')) {
    if (reportCheck() !== 0) return 1
    console.log(`Applying pending migrations to ${DATABASE} (remote) ...`)
    return run('bunx', ['wrangler', 'd1', 'migrations', 'apply', DATABASE, '--remote'])
  }

  if (argv.includes('--check')) return reportCheck()
  return takeBackup()
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (invokedDirectly) process.exit(main())
