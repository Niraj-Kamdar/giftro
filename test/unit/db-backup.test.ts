import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  backupFileName,
  checkBackup,
  formatAge,
  MAX_BACKUP_AGE_MS,
  newestBackup,
} from '../../scripts/db-backup.mjs'

const NOW = Date.parse('2026-12-14T12:00:00Z')
const HOUR = 60 * 60 * 1000

const dirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'giftro-backup-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true })
})

/** A file whose mtime is `ageMs` before NOW, whatever the wall clock says. */
function writeBackup(dir: string, name: string, ageMs: number, contents = '-- dump'): string {
  const path = join(dir, name)
  writeFileSync(path, contents)
  const mtime = new Date(NOW - ageMs)
  utimesSync(path, mtime, mtime)
  return path
}

describe('backupFileName', () => {
  it('stamps the export and keeps the name portable', () => {
    const name = backupFileName(new Date('2026-12-14T09:30:00.123Z'))
    expect(name).toBe('giftro-2026-12-14T09-30-00-123Z.sql')
    expect(name).not.toContain(':')
  })
})

describe('formatAge', () => {
  it('reads as a duration a person waits in', () => {
    expect(formatAge(5_000)).toBe('5s')
    expect(formatAge(90_000)).toBe('1m')
    expect(formatAge(2 * HOUR + 5 * 60_000)).toBe('2h 5m')
    expect(formatAge(50 * HOUR)).toBe('2d 2h')
  })
})

describe('newestBackup', () => {
  it('is null for a directory that does not exist or holds no export', () => {
    expect(newestBackup(join(tempDir(), 'missing'))).toBeNull()
    expect(newestBackup(tempDir())).toBeNull()
  })

  it('picks the most recently modified .sql file and ignores everything else', () => {
    const dir = tempDir()
    writeBackup(dir, 'older.sql', 2 * HOUR)
    const newer = writeBackup(dir, 'newer.sql', HOUR)
    writeBackup(dir, 'notes.txt', 0)
    mkdirSync(join(dir, 'archive.sql'))

    expect(newestBackup(dir)?.path).toBe(newer)
  })
})

describe('checkBackup', () => {
  it('refuses when there is no export at all', () => {
    expect(checkBackup({ dir: join(tempDir(), 'missing'), now: NOW })).toEqual({
      ok: false,
      reason: 'NO_BACKUP',
    })
    expect(checkBackup({ dir: tempDir(), now: NOW })).toEqual({ ok: false, reason: 'NO_BACKUP' })
  })

  it('accepts a recent, non-empty export', () => {
    const dir = tempDir()
    const path = writeBackup(dir, 'fresh.sql', HOUR)
    expect(checkBackup({ dir, now: NOW })).toEqual({ ok: true, path, ageMs: HOUR })
  })

  it('accepts the boundary and refuses one millisecond past it', () => {
    const dir = tempDir()
    const path = writeBackup(dir, 'edge.sql', MAX_BACKUP_AGE_MS)
    expect(checkBackup({ dir, now: NOW }).ok).toBe(true)

    const past = new Date(NOW - MAX_BACKUP_AGE_MS - 1)
    utimesSync(path, past, past)
    expect(checkBackup({ dir, now: NOW })).toEqual({
      ok: false,
      reason: 'STALE_BACKUP',
      path,
      ageMs: MAX_BACKUP_AGE_MS + 1,
    })
  })

  it('refuses an empty export even when it is fresh', () => {
    const dir = tempDir()
    const path = writeBackup(dir, 'empty.sql', HOUR, '')
    expect(checkBackup({ dir, now: NOW })).toEqual({ ok: false, reason: 'EMPTY_BACKUP', path })
  })

  // An older good export does not excuse a fresh empty one: an empty file is
  // what a failed export leaves, and it is the one that would be restored.
  it('judges the newest export, not any old one', () => {
    const dir = tempDir()
    writeBackup(dir, 'good.sql', 3 * HOUR)
    const newest = writeBackup(dir, 'newest.sql', HOUR, '')
    expect(checkBackup({ dir, now: NOW })).toEqual({
      ok: false,
      reason: 'EMPTY_BACKUP',
      path: newest,
    })
  })
})
