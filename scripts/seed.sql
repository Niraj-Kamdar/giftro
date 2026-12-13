-- Local-only seed data, for manual poking and for the Playwright suite.
--
-- Applied by `bun run seed`, which always passes `--local`: this file is never
-- meant for a deployed database, and the command it runs cannot reach one.
--
-- Idempotent by upsert rather than by delete-then-insert: re-running it resets
-- these two demo profiles to a known state without destroying anything else in
-- your local D1. The handles are deliberately synthetic (`demo-*`) so it cannot
-- overwrite a profile you claimed while developing.
--
-- The owner wallets are the fixed addresses the tests use. They hold no keys
-- and sign nothing; the e2e suite forges a dev session cookie for the first
-- one, and the edit gate compares against `owner_id`.

INSERT INTO profile (
  id, handle, kind, display_name, title, bio, seed, joined_on, comms,
  banner_config, banner_url, og_url, owner_id, rev, created_at, updated_at
) VALUES
  (
    'seed-demo-dev',
    'demo-dev',
    'USER',
    'DEMO DEV',
    'BUILDER',
    'A seeded profile for local development. Safe to edit; `bun run seed` resets it.',
    7231,
    '2021-03-01',
    '[{"label":"X","handle":"demo_dev","tone":"sky"},{"label":"GITHUB","handle":"demo-dev","tone":"lavender"}]',
    NULL,
    NULL,
    NULL,
    '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
    1,
    '2026-01-01T00:00:00.000Z',
    '2026-01-01T00:00:00.000Z'
  ),
  (
    'seed-demo-org',
    'demo-org',
    'ORG',
    'DEMO ORG',
    'COMMUNITY',
    'A seeded organisation profile for local development.',
    4242,
    '2025-02-01',
    '[{"label":"SITE","handle":"demo.org","tone":"banana"}]',
    NULL,
    NULL,
    NULL,
    'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct',
    1,
    '2026-01-01T00:00:00.000Z',
    '2026-01-01T00:00:00.000Z'
  )
ON CONFLICT (handle) DO UPDATE SET
  kind          = excluded.kind,
  display_name  = excluded.display_name,
  title         = excluded.title,
  bio           = excluded.bio,
  seed          = excluded.seed,
  joined_on     = excluded.joined_on,
  comms         = excluded.comms,
  owner_id      = excluded.owner_id,
  updated_at    = excluded.updated_at;

-- Quests hang off whichever row is at the handle, so a profile that already
-- existed under a different id still gets them.
INSERT INTO quest (
  id, profile_id, type, status, title, blurb, stack, link, dated_on,
  pinned, sort, created_at, updated_at
)
SELECT
  'seed-quest-demo-giftro',
  id,
  'PROJECT',
  'SHIPPED',
  'GIFTRO',
  'Animated typing-intro GIFs for GitHub READMEs.',
  '["React","Canvas","gif.js"]',
  'github.com/Niraj-Kamdar/giftro',
  '2026-08-01',
  1,
  0,
  '2026-01-01T00:00:00.000Z',
  '2026-01-01T00:00:00.000Z'
FROM profile WHERE handle = 'demo-dev'
ON CONFLICT (id) DO UPDATE SET
  profile_id = excluded.profile_id,
  title      = excluded.title,
  blurb      = excluded.blurb,
  stack      = excluded.stack,
  link       = excluded.link,
  dated_on   = excluded.dated_on,
  pinned     = excluded.pinned,
  sort       = excluded.sort;

INSERT INTO quest (
  id, profile_id, type, status, title, blurb, stack, link, dated_on,
  pinned, sort, created_at, updated_at
)
SELECT
  'seed-quest-demo-essay',
  id,
  'CONTENT',
  'SHIPPED',
  'WASM WITHOUT THE HYPE',
  'What actually gets faster when you compile to WebAssembly.',
  '["Essay"]',
  'demo.dev/wasm',
  '2025-03-01',
  0,
  1,
  '2026-01-01T00:00:00.000Z',
  '2026-01-01T00:00:00.000Z'
FROM profile WHERE handle = 'demo-dev'
ON CONFLICT (id) DO UPDATE SET
  profile_id = excluded.profile_id,
  title      = excluded.title,
  blurb      = excluded.blurb,
  stack      = excluded.stack,
  link       = excluded.link,
  dated_on   = excluded.dated_on,
  pinned     = excluded.pinned,
  sort       = excluded.sort;

INSERT INTO quest (
  id, profile_id, type, status, title, blurb, stack, link, dated_on,
  pinned, sort, created_at, updated_at
)
SELECT
  'seed-quest-demo-org',
  id,
  'PROJECT',
  'IN_PROGRESS',
  'FIRST ISSUANCE',
  'Badges for the people who show up.',
  '["Solana","Metaplex"]',
  NULL,
  NULL,
  1,
  0,
  '2026-01-01T00:00:00.000Z',
  '2026-01-01T00:00:00.000Z'
FROM profile WHERE handle = 'demo-org'
ON CONFLICT (id) DO UPDATE SET
  profile_id = excluded.profile_id,
  title      = excluded.title,
  blurb      = excluded.blurb,
  stack      = excluded.stack,
  link       = excluded.link,
  dated_on   = excluded.dated_on,
  pinned     = excluded.pinned,
  sort       = excluded.sort;
