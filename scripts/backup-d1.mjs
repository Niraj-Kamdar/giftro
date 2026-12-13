#!/usr/bin/env bun
// X-117: export D1 to a timestamped SQL file before anything risky.
//
//   bun scripts/backup-d1.mjs                    # remote giftro -> backups/
//   bun scripts/backup-d1.mjs --local            # this machine's miniflare D1
//   bun scripts/backup-d1.mjs --out /tmp/x.sql
//   bun scripts/backup-d1.mjs --full             # one plain wrangler export
//
// Why this is not just `wrangler d1 export`: this database has FTS5 virtual
// tables (`profile_fts`, `quest_fts`, …), and the exporter refuses to dump a
// database containing them -- "cannot export databases with Virtual Tables
// (fts5)" -- even with `--no-data`. A backup command that fails on the real
// schema is not a backup command.
//
// So the default is a logical data backup: ask D1 for its real tables, skip
// the virtual ones and their shadow tables, and export the rest with
// `--no-schema --table …` in one wrangler call. The schema is not lost -- it
// lives in `migrations/`, and the dump's header records the latest one -- so a
// restore is "apply migrations, then import this file". The FTS index is
// rebuilt by its triggers as rows insert.
//
// `--full` keeps the plain single-file export for the day wrangler can dump a
// virtual table, or for a schema-only copy of a database that has none.
//
// Restoring is deliberately not automated: it is destructive. The commands,
// including the safer Time Travel option, are in docs/deployment.md.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { parseArgs } from 'node:util'

const ROOT = join(import.meta.dirname, '..')
const MIGRATIONS = join(ROOT, 'migrations')
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'wrangler-dist', 'cli.js')

const { values } = parseArgs({
  options: {
    database: { type: 'string', default: 'giftro' },
    local: { type: 'boolean', default: false },
    full: { type: 'boolean', default: false },
    out: { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
})

if (values.help) {
  console.log(`Usage: bun scripts/backup-d1.mjs [options]

  --database <name>  D1 database name (default giftro)
  --local            export the local miniflare database instead of remote
  --full             one plain wrangler export (fails on FTS5 databases)
  --out <path>       output file (default backups/<db>-<remote|local>-<timestamp>.sql)
  -h, --help`)
  process.exit(0)
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const out = resolve(
  values.out ?? join(ROOT, 'backups', `${values.database}-${values.local ? 'local' : 'remote'}-${stamp}.sql`),
)
if (existsSync(out)) {
  console.error(`backup-d1: refusing to overwrite ${out}`)
  process.exit(1)
}
mkdirSync(dirname(out), { recursive: true })

const target = values.local ? '--local' : '--remote'

/** Runs the local wrangler CLI with this runtime and returns its stdout. */
function wrangler(args, { capture = false } = {}) {
  const result = spawnSync(process.execPath, ['--no-warnings', WRANGLER, ...args], {
    cwd: ROOT,
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8',
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    console.error(`backup-d1: wrangler ${args.slice(0, 3).join(' ')} exited with ${result.status}`)
    process.exit(result.status ?? 1)
  }
  return result.stdout ?? ''
}

/** `wrangler d1 execute --json` wraps rows in a one-element array. */
function query(command) {
  const stdout = wrangler(['d1', 'execute', values.database, target, '--json', '--command', command], {
    capture: true,
  })
  const start = stdout.indexOf('[')
  const end = stdout.lastIndexOf(']')
  if (start === -1 || end === -1) throw new Error('could not read wrangler JSON output')
  return JSON.parse(stdout.slice(start, end + 1))[0].results
}

if (values.full) {
  console.log(`backup-d1: exporting ${values.database} (${values.local ? 'local' : 'remote'}) to ${out}`)
  wrangler(['d1', 'export', values.database, target, '--output', out])
} else {
  const tables = query(
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY rowid",
  ).map((row) => row.name)

  // Virtual tables cannot be dumped, and their shadow tables are derived from
  // them anyway. Their content is rebuilt from the base tables by triggers.
  const virtual = new Set(
    query("SELECT name FROM sqlite_master WHERE sql LIKE 'CREATE VIRTUAL TABLE%'").map(
      (row) => row.name,
    ),
  )
  const real = tables.filter(
    (name) =>
      name !== 'd1_migrations' &&
      !name.startsWith('sqlite_') &&
      // Cloudflare's own bookkeeping table, not the app's data.
      !name.startsWith('_cf_') &&
      ![...virtual].some((fts) => name === fts || name.startsWith(`${fts}_`)),
  )
  if (real.length === 0) {
    console.error('backup-d1: found no tables to export -- is the database migrated?')
    process.exit(1)
  }

  const latestMigration = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort().at(-1)

  // Some migrations seed rows (0008 inserts the blog slugs). A restore applies
  // migrations first, so those rows already exist and a plain INSERT would hit
  // a UNIQUE constraint. Clear exactly the tables a migration seeds, and only
  // those, before importing the backup's version of them.
  const seeded = new Set()
  for (const name of readdirSync(MIGRATIONS).filter((entry) => entry.endsWith('.sql'))) {
    const sql = readFileSync(join(MIGRATIONS, name), 'utf8')
    for (const match of sql.matchAll(/^\s*INSERT INTO\s+"?([a-z_][a-z0-9_]*)"?/gim)) {
      seeded.add(match[1])
    }
  }
  const seededReal = real.filter((name) => seeded.has(name))

  const scratch = `${out}.partial`
  console.log(
    `backup-d1: ${real.length} tables, ${virtual.size} virtual table(s) skipped, schema at ${latestMigration}`,
  )
  wrangler([
    'd1',
    'export',
    values.database,
    target,
    '--no-schema',
    ...real.flatMap((name) => ['--table', name]),
    '--output',
    scratch,
  ])

  const header = [
    '-- Giftro D1 logical backup',
    `-- database: ${values.database} (${values.local ? 'local' : 'remote'})`,
    `-- created: ${new Date().toISOString()}`,
    `-- schema: migrations through ${latestMigration}`,
    `-- tables: ${real.join(', ')}`,
    `-- skipped (virtual, rebuilt by triggers): ${[...virtual].join(', ') || 'none'}`,
    ...(seededReal.length > 0
      ? [`-- seeded by migrations, cleared before import: ${seededReal.join(', ')}`]
      : []),
    '--',
    '-- Restore into a database migrated to the same schema, then import this',
    '-- file. docs/deployment.md, "Backup and restore".',
    'PRAGMA defer_foreign_keys=TRUE;',
    ...seededReal.map((name) => `DELETE FROM "${name}";`),
    '',
  ].join('\n')

  writeFileSync(out, header + readFileSync(scratch, 'utf8'))
  rmSync(scratch, { force: true })
}

if (!existsSync(out)) {
  console.error('backup-d1: wrangler succeeded but wrote no file.')
  process.exit(1)
}

const bytes = statSync(out).size
const sha256 = createHash('sha256').update(readFileSync(out)).digest('hex')
console.log(`backup-d1: ${(bytes / 1024).toFixed(1)} KiB, sha256 ${sha256}`)
console.log('backup-d1: keep it off this machine; restoring is in docs/deployment.md.')
