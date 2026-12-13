# Compressed NFT batch issuance (F-070) -- not implemented

**Status: unfinished, deliberately.** The dependency this needs is not in the
repository, and adding it is outside this change's ownership (it would change
`package.json` and `bun.lock`). Nothing was hacked around it.

## What is missing

Compressed NFTs on Solana are Metaplex Bubblegum assets stored in a Merkle
tree owned by the SPL Account Compression program. None of that stack is
installed:

- `@metaplex-foundation/mpl-bubblegum` -- the Bubblegum client (`mintV1`,
  `createTree`, transfer/burn/decompress instructions and the tree config).
- The SPL Account Compression program client (Bubblegum's `createTree` wraps
  it; `@metaplex-foundation/mpl-account-compression` or the equivalent
  `@solana/spl-account-compression` client).

The existing Core mint (`@metaplex-foundation/mpl-core`) cannot produce a
compressed asset -- they are different programs and different account models.
So there is no way to do this with what is already here.

## What a real implementation needs

1. **Dependencies** added to `package.json`, with a bundle check: the
   Bubblegum client is browser-side code in this flow, and the org console is a
   `client:only` island, so it must be loaded lazily exactly like
   `badgeTransaction.ts` is.
2. **A Merkle tree.** Trees are accounts with a fixed capacity and a rent the
   creator pays up front -- far larger than one asset's rent, and the reason
   compression only pays off at volume. The org wallet creates and funds the
   tree once; each later mint is cheap.
3. **DAS proof verification.** `getAssetProof` returns the Merkle proof and
   root; the server must verify the asset id is in the tree at that leaf before
   recording anything. `das.ts` already distinguishes "not indexed yet" from
   "not yours", and the same care is needed here -- a compressed asset is
   proven, not read like a Core asset.
4. **Soulbound semantics.** Bubblegum has no `PermanentFreezeDelegate`.
   Non-transferability comes from a `PermanentFreezeDelegate`-equivalent
   (Bubblegum's own freeze, or a program-level restriction) or from leaving the
   asset in a non-transferable state. This needs a decision before any batch
   issuance is honest about being soulbound -- the current Core mint's
   guarantee does not translate automatically.
5. **A migration.** `badge.mint_address` assumes one address per badge. A
   compressed batch shares a tree and identifies each asset by leaf index, so
   the row would need `(tree_address, leaf_index, asset_id)` at minimum.
6. **Metadata.** Compressed assets point at the same kind of URI, but the
   metadata is stored in the tree's data and must be written at mint time, not
   served and updated later from D1. The badge metadata route stays useful, but
   it becomes the document pinned at issuance rather than a live view.

## What is done instead

- Single-badge soulbound Core mint: `src/lib/mint/badgeTransaction.ts` and
  `src/lib/api/badgeMint.ts` (F-059, F-071).
- Batch issuance to *many recipients* already exists off-chain
  (`POST /api/org/:handle/badges/batch`); what it does not do is mint them all
  on-chain in one cheap transaction.

## Verdict

F-070 stays in the backlog until the Bubblegum dependency can be added (and
bundle-checked) and the soulbound question is answered. Adding the package
without those two would produce transferable compressed badges -- the exact
property the badge does not want.
