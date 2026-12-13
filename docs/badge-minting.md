# Badge minting (F-059, F-071)

A badge is a third-party claim: an org issues it, a person holds it. Minting
turns that claim into a Metaplex Core asset on Solana. It is optional and
always will be -- a badge works off-chain -- and the on-chain half is a
permanent, soulbound record rather than a transferable token.

## Who pays what (F-071)

| Party | Signs | Pays | Needs SOL |
|---|---|---|---|
| **Org wallet** (owner or an `ISSUER` member) | yes -- the one transaction | network fee + asset rent (about 0.003 SOL) | yes |
| **Recipient** | **no** | nothing | **no** |
| Giftro | no | nothing | no |

The org wallet is the transaction's fee payer and the asset's creation
authority. The recipient is passed as Core's `owner`, which places the finished
asset in their wallet without their key ever being involved: `create` requires
the payer/authority and the fresh asset keypair, not the owner. That is what
makes this sponsored issuance rather than a gift that asks the recipient to
fund it first.

There is no server keypair and no custody anywhere in this flow. Giftro quotes
nothing, holds nothing, and can only *record* what the chain already shows.

## Flow

1. **GET** `/api/org/:handle/badges/:id/mint` -- org-gated (`ISSUE`). Returns the
   public mint config, the badge's permanent metadata path, a 32-byte-safe asset
   name and the recipient wallet. Refuses a revoked, already-minted or
   wallet-less badge.
2. **The org's own wallet signs one transaction** that creates the asset with
   `owner = recipient` and a `PermanentFreezeDelegate` whose authority is
   `None`. The asset keypair signs its own creation and is discarded.
3. **POST** `/api/org/:handle/badges/:id/mint` with `{ asset, signature }` --
   org-gated again. The server re-reads the asset over DAS and records it only
   if the chain agrees: owned by the badge's recipient, frozen, not burned, and
   its immutable metadata URI names *this* badge.

The third step is the security property. The org controls both the badge row
and the transaction, so ownership alone would let it point badge A at badge B's
asset. The metadata path (`/api/metadata/badge/<badgeId>.json`) is the link that
cannot be rewritten after creation.

## Why the asset cannot be revoked

Soulbound is `PermanentFreezeDelegate` with `authority: None`. Nobody -- the
org, the recipient, or Giftro -- can thaw, transfer or burn it. A mistaken badge
is therefore permanent, and the honest remedy is the off-chain dispute flag
(F-132) on the badge detail page, not a claim that we can delete it.
