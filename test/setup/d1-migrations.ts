import { applyD1Migrations } from 'cloudflare:test'
import { env } from 'cloudflare:workers'

// Runs once per test file, before isolated storage is snapshotted — so every
// test starts from a migrated but empty database.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
