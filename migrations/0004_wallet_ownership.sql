-- Turning on the auth gate `owner_id` was reserved for.
--
-- `profile.owner_id` has existed since 0001_init.sql, unindexed and unwritten,
-- specifically so this moment would be an UPDATE rather than a migration over
-- ownerless rows. It still gets neither a NOT NULL nor a FK here: existing rows
-- stay ownerless until a connected wallet claims them (see the application-level
-- lazy-claim policy), and a wallet address is not a row in any table this
-- database owns.

-- "Does this wallet already own a profile" is the sign-in lookup, run on every
-- landing-page visit with a connected wallet — worth an index. Partial because
-- most rows are still ownerless and a full index would just be dead weight.
CREATE INDEX profile_by_owner ON profile (owner_id) WHERE owner_id IS NOT NULL;

-- Org requests didn't need a filer's identity when only an admin ever decided
-- them. They do now: approval carries this into the profile it creates, so the
-- org's admin wallet is set at the same moment the profile is, not backfilled.
ALTER TABLE org_request ADD COLUMN owner_id TEXT;
