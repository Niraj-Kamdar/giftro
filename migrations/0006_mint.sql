-- Minting a profile as a soulbound Metaplex Core asset.
--
-- What this table does NOT become: a ledger. The chain is the ledger, and the
-- asset it holds is authoritative about ownership and existence. These columns
-- are a *cache of a fact we already proved* — that a given asset was created
-- for this profile by this profile's owner — so that rendering a sheet does not
-- cost a DAS round-trip, and so an owner-only "you haven't minted" call to
-- action can be decided from the same row the page already read.
--
-- The consequence to accept: if the asset is later burned out from under us,
-- this row is stale until something re-checks it. That is the same tradeoff
-- `banner_url` already makes with R2, and it is the right way round — a sheet
-- that renders is worth more than a sheet that is provably in sync.

-- The Core asset address. NULL is the overwhelmingly common state: minting is
-- optional and always will be, so this column being empty is not a pending
-- migration, it is a user who said no.
ALTER TABLE profile ADD COLUMN mint_asset TEXT;

-- The transaction that created it, kept so a support question ("did my mint go
-- through?") is answerable without asking the user to find it in their wallet.
ALTER TABLE profile ADD COLUMN mint_signature TEXT;

ALTER TABLE profile ADD COLUMN minted_at TEXT;

-- The donation, recorded in both denominations on purpose. Lamports is what
-- actually moved and is checkable against the chain; cents is what the user
-- was shown and agreed to, and the two only agree at the SOL price of that
-- moment. Storing the quote alongside the payment is what makes a later
-- "why did $1 cost that much SOL" answerable. 0 is a legitimate value — a free
-- mint is a first-class option, not a failure to donate.
ALTER TABLE profile ADD COLUMN donation_lamports INTEGER;
ALTER TABLE profile ADD COLUMN donation_cents INTEGER;

-- One asset per profile, and no asset claimed by two profiles. Partial for the
-- same reason `profile_by_owner` is: most rows are unminted and a full index
-- would be mostly NULLs. This is also the race guard — two concurrent mint
-- confirmations for one profile cannot both commit.
CREATE UNIQUE INDEX profile_by_mint_asset ON profile (mint_asset) WHERE mint_asset IS NOT NULL;
