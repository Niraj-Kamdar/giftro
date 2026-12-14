#!/usr/bin/env bun
// X-171: disaster-recovery drill.
//
// Restores a Giftro logical backup into a throwaway SQLite database, applies
// the committed migrations first exactly as a real restore does, and then
// proves the result is sound. It never touches the local dev database, D1, or
// the network -- everything happens in a temp directory that is deleted at the
// end.
//
//   bun scripts/dr-drill.mjs                        newest backup in backups/
//   bun scripts/dr-drill.mjs --backup backups/x.sql
//   bun scripts/dr-drill.mjs --keep                 keep the restored db to inspect
//   bun scripts/dr-drill.mjs --json                 machine-readable result
//
// A pass is: every migration applies, the backup imports without an SQL error,
// `PRAGMA integrity_check` is ok, there are no dangling foreign keys, and every
// FTS index agrees with its content table. The measured restore time is the
// number to record in docs/dr.md.
//
// Producing the backup is a separate, deliberate act (it needs D1):
//   bun scripts/backup-d1.mjs           # or --local
//   bun run db:migrate:remote           # refuses without a fresh one

import { Database } from 'bun:sqlite'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const MIGRATIONS = join(ROOT, 'migrations')
const BACKUPS = join(ROOT, 'backups')

const args = process.argv.slice(2)
const has = (flag) => args.includes(flag)
const valueOf = (flag) => {
  const index = args.indexOf(flag)
  return index === -1 ? undefined : args[index + 1]
}

if (has('--help') || has('-h')) {
  console.log(`Usage: bun scripts/dr-drill.mjs [options]

  --backup <path>   backup file (default: newest .sql in backups/)
  --keep            keep the restored database and print its path
  --json            machine-readable result
  -h, --help`)
  process.exit(0)
}

function newestBackup() {
  if (!existsSync(BACKUPS)) return null
  const files = readdirSync(BACKUPS)
    .filter((name) => name.endsWith('.sql'))
    .map((name) => join(BACKUPS, name))
    .filter((path) => statSync(path).isFile())
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  return files[0] ?? null
}

const backupPath = resolve(valueOf('--backup') ?? newestBackup() ?? '')
if (!valueOf('--backup') && !existsSync(backupPath)) {
  console.error('dr-drill: no backup in backups/. Take one first: bun scripts/backup-d1.mjs')
  process.exit(1)
}
if (!existsSync(backupPath)) {
  console.error(`dr-drill: ${backupPath} does not exist`)
  process.exit(1)
}

const backupSql = readFileSync(backupPath, 'utf8')
if (backupSql.trim().length === 0) {
  console.error(`dr-drill: ${backupPath} is empty`)
  process.exit(1)
}

// The logical backup is data-only by design; the schema comes from
// migrations/. A plain `wrangler d1 export` contains CREATE TABLE and would
// collide with them, so say so rather than failing halfway through an import.
if (/^\s*CREATE\s+(TABLE|VIRTUAL TABLE|INDEX)/im.test(backupSql)) {
  console.error(
    'dr-drill: this file contains schema statements. Use the logical backup (scripts/backup-d1.mjs), not `--full`.',
  )
  process.exit(1)
}

const migrationFiles = readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith('.sql'))
  .sort()

const latestMigration = migrationFiles.at(-1)
const headerSchema = /^-- schema: migrations through (\S+)$/m.exec(backupSql)?.[1]

const checks = []
const failures = []
const check = (name, ok, detail = '') => {
  checks.push({ name, ok, detail })
  if (!ok) failures.push(name)
}

// 1. Apply the schema exactly as a restore does.
const workdir = mkdtempSync(join(tmpdir(), 'giftro-dr-'))
const databasePath = join(workdir, 'restored.sqlite')
const db = new Database(databasePath)

const migrateStart = performance.now()
try {
  for (const name of migrationFiles) {
    db.exec(readFileSync(join(MIGRATIONS, name), 'utf8'))
  }
} catch (error) {
  console.error(`dr-drill: migration failed: ${error.message}`)
  process.exit(1)
}
const migrateMs = performance.now() - migrateStart

check(
  'backup schema matches the newest migration',
  headerSchema === undefined || headerSchema === latestMigration,
  headerSchema
    ? `backup is at ${headerSchema}, repo at ${latestMigration}`
    : 'no schema header (plain export?)',
)

// 2. Import the data. Foreign keys stay off during the import, as they do in a
// real restore, and are checked afterwards instead of aborting halfway.
const restoreStart = performance.now()
try {
  db.exec(backupSql)
} catch (error) {
  console.error(`dr-drill: import failed: ${error.message}`)
  rmSync(workdir, { recursive: true, force: true })
  process.exit(1)
}
const restoreMs = performance.now() - restoreStart

// 3. Prove the restored database is coherent.
const integrity = db.query('PRAGMA integrity_check').all()
check(
  'integrity_check',
  integrity.length === 1 && Object.values(integrity[0])[0] === 'ok',
  JSON.stringify(integrity).slice(0, 200),
)

const dangling = db.query('PRAGMA foreign_key_check').all()
check('foreign_key_check', dangling.length === 0, `${dangling.length} dangling row(s)`)

const virtualTables = db
  .query("SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL TABLE%'")
  .all()
  .map((row) => row.name)

for (const name of virtualTables) {
  try {
    db.exec(`INSERT INTO "${name}"("${name}") VALUES('integrity-check')`)
    check(`fts integrity: ${name}`, true)
  } catch (error) {
    check(`fts integrity: ${name}`, false, error.message)
  }
}

const tables = db
  .query(
    `SELECT name FROM sqlite_master
     WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'
     ORDER BY name`,
  )
  .all()
  .map((row) => row.name)
  .filter((name) => !virtualTables.includes(name))
  .filter((name) => !virtualTables.some((fts) => name.startsWith(`${fts}_`)))

const counts = {}
for (const name of tables) {
  counts[name] = db.query(`SELECT count(*) AS n FROM "${name}"`).get().n
}
const nonEmpty = Object.entries(counts).filter(([, n]) => n > 0)
check('restored rows exist', nonEmpty.length > 0, `${nonEmpty.length} non-empty table(s)`)

db.close()

const result = {
  backup: backupPath,
  bytes: backupSql.length,
  migrations: migrationFiles.length,
  latestMigration,
  headerSchema: headerSchema ?? null,
  migrateMs: Math.round(migrateMs),
  restoreMs: Math.round(restoreMs),
  checks,
  counts,
}

if (has('--json')) {
  console.log(JSON.stringify(result, null, 2))
} else {
  console.log(`DR drill: ${backupPath} (${(backupSql.length / 1024).toFixed(1)} KiB)`)
  console.log(`  schema: ${migrationFiles.length} migrations in ${result.migrateMs} ms`)
  console.log(`  data:   imported in ${result.restoreMs} ms`)
  console.log('')
  for (const entry of checks) {
    console.log(
      `  ${entry.ok ? 'ok  ' : 'FAIL'} ${entry.name}${entry.detail ? ` -- ${entry.detail}` : ''}`,
    )
  }
  console.log('')
  console.log(
    `  tables: ${tables.length} restored, ${nonEmpty.length} non-empty (${nonEmpty
      .map(([name, n]) => `${name}=${n}`)
      .join(', ')})`,
  )
}

if (has('--keep')) {
  console.log(`\nKept: ${databasePath}`)
} else {
  rmSync(workdir, { recursive: true, force: true })
}

if (failures.length > 0) {
  console.error(`\ndr-drill: FAILED (${failures.join(', ')})`)
  process.exit(1)
}
console.log('\ndr-drill: PASS -- record the restore time in docs/dr.md')
