// Types for scripts/db-backup.mjs, which is JavaScript so it runs under bun
// without a build step. Kept beside it so the unit test can import it.

export const DATABASE: string
export const BACKUP_DIR: string
export const MAX_BACKUP_AGE_MS: number

export type BackupFile = { path: string; mtimeMs: number; size: number }

export type BackupCheck =
  | { ok: true; path: string; ageMs: number }
  | {
      ok: false
      reason: 'NO_BACKUP' | 'EMPTY_BACKUP' | 'STALE_BACKUP'
      path?: string
      ageMs?: number
    }

export function backupFileName(date?: Date): string
export function formatAge(ms: number): string
export function newestBackup(dir: string): BackupFile | null
export function checkBackup(options?: {
  dir?: string
  now?: number
  maxAgeMs?: number
}): BackupCheck
export function main(argv?: string[]): number
