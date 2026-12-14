# Disaster recovery

What survives what, how to get back, and the drill that proves the restore path
before it is needed. The commands for a real restore stay in
[deployment.md §10](./deployment.md#10-backup-and-restore); this document is the
plan and the exercise.

## What can be lost, and what gets it back

| Asset                                   | Copy that survives                                      | Recovery                                                                          | RPO                                       | RTO       |
| --------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------- | --------- |
| Code, migrations, docs                  | Git + the deployed version                              | Redeploy a previous version                                                       | 0                                         | minutes   |
| D1 `giftro`                             | Time Travel (remote, 30 days) + `backups/*.sql`         | Time Travel for a recent mistake, logical restore otherwise                       | 24h for a backup, seconds for Time Travel | 15-60 min |
| KV `SESSION`                            | Nothing, by design                                      | Sessions invalidate; people sign in again                                         | n/a                                       | 0         |
| R2 `giftro-assets`                      | Uploaded media only                                     | No second copy today -- see the gap below                                         | n/a                                       | n/a       |
| Secrets (`SESSION_SECRET`, RPC keys, …) | Provider dashboards + wherever the operator stores them | Re-issue, then `wrangler secret put`                                              | n/a                                       | 30 min    |
| On-chain mints                          | Solana ledger                                           | Nothing to restore -- soulbound assets are permanent                              | n/a                                       | n/a       |
| Access config, Logpush, cost alerts     | Cloudflare dashboard                                    | Recreate from [deployment.md](./deployment.md) and [inventory.md](./inventory.md) | n/a                                       | 1h        |

Two honest gaps:

- **R2 has no versioning or replication configured.** A deleted bucket is a
  lost bucket. If uploaded media ever matters, turn on R2 object versioning or
  a lifecycle copy, and add it here before claiming R2 is recoverable.
- **KV is deliberately expendable.** Losing it signs everyone out and resets
  revocation markers; cookies are MACed with `SESSION_SECRET`, so they still
  verify until their own expiry. That is a degradation, not data loss.

## Targets

| Target             | Value        | Why                                                                                                                     |
| ------------------ | ------------ | ----------------------------------------------------------------------------------------------------------------------- |
| RPO (database)     | **24 hours** | The migration gate already demands a backup less than a day old; a daily export keeps that true outside migrations too. |
| RPO (code/secrets) | 0 / re-issue | Git has every commit; a secret is re-issued, never recovered.                                                           |
| RTO (database)     | **1 hour**   | Restore is a single import plus verification; the drill measures it.                                                    |
| RTO (site)         | 15 minutes   | Rolling back a Worker version is fast; a bad deploy is the most likely disaster.                                        |

## Scenarios

### 1. A bad migration or a bad manual write (most likely)

Prefer Time Travel -- it is seconds, not minutes:

```bash
bunx wrangler d1 time-travel info giftro
bunx wrangler d1 time-travel restore giftro --timestamp <unix-seconds>
```

A restore is itself a write: note the bookmark it prints. Then verify the site
renders a known handle and `SELECT count(*) FROM profile` looks sane.

### 2. D1 is corrupt or a restore from a backup is needed

1. Take one more backup if the database is readable at all:
   `bun scripts/backup-d1.mjs`.
2. Apply migrations, then import: [deployment.md §10](./deployment.md#10-backup-and-restore).
3. Run the FTS integrity check, count rows against the source, and load a known
   sheet before declaring it done.

### 3. A bad deploy (code, not data)

The Worker keeps previous versions:

```bash
bunx wrangler deployments list
bunx wrangler rollback [deployment-id]
```

Rolling back code does **not** roll back a migration or a `wrangler.jsonc`
change -- config is a build input ([deployment.md §1.3](./deployment.md#13-config-is-a-build-input-not-a-deploy-input)). If the deploy
carried a schema change, treat it as scenario 1 instead.

### 4. A leaked secret

Follow the rotation order in [deployment.md §3.6](./deployment.md#36-rotation-plan):
create, install, rebuild if it is a var, verify, revoke. `SESSION_SECRET` signs
everyone out, which is the point. The inventory of what exists is
[inventory.md](./inventory.md).

### 5. Account loss or compromise

The Cloudflare account owns the Worker, D1, KV, R2 and the zone. A second
account-level credential (another super-admin or an API token held elsewhere)
is the only thing that makes this recoverable, and it is an organisational
control, not a repo one. The same is true of the Solana treasury keypair.

## The drill

Run **quarterly**, and after any change to the backup format or restore path.
It restores into a throwaway SQLite database -- no D1, no network, no dev
database touched:

```bash
bun scripts/backup-d1.mjs        # take a current backup first
bun scripts/dr-drill.mjs         # newest backup in backups/
bun scripts/dr-drill.mjs --keep  # keep the restored file to poke at
```

It applies every committed migration, imports the backup, and fails unless:

- the backup's recorded schema matches the newest migration,
- the import raises no SQL error,
- `PRAGMA integrity_check` is `ok`,
- `PRAGMA foreign_key_check` finds nothing dangling,
- every FTS5 index passes its own `integrity-check`,
- at least one table has rows.

It prints the measured migrate and restore times, which is the RTO evidence.

A full drill also restores into a **staging** database and loads the site
against it -- that half needs the staging environment (X-155), so the local
drill is the part that can run today.

### Drill log

| Date       | Operator           | Backup                       | Restore time                  | Result | Notes                                                                             |
| ---------- | ------------------ | ---------------------------- | ----------------------------- | ------ | --------------------------------------------------------------------------------- |
| 2026-12-14 | agent (local only) | local seeded export, 4.7 KiB | 3 ms import, 50 ms migrations | PASS   | Exercise of the script, not a production-data drill. Record real drills below it. |

A drill that has never failed is a drill that has never been pushed. Try `--backup`
with a `--full` export once: it should refuse, because that file has schema in it.
