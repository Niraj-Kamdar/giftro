---
title: We Mint NFTs on Solana and Our Server Has Never Held a Private Key — Here's the Trick
description: A quote-sign-verify-record flow where the user's own wallet signs the mint, the server never holds a key, and every soulbound claim is checked against the chain instead of trusted.
date: 2026-08-25
author: Niraj Kamdar
tags: [solana, web3, minting, metaplex]
---

# We Mint NFTs on Solana and Our Server Has Never Held a Private Key — Here's the Trick

You've probably been burned by web3 before. Some app asked for your private key or wanted custody of your wallet, and every instinct told you to run. At Giftro, we did the opposite: we built minting so your server never touches crypto credentials, ever. The result is a flow that's simultaneously more secure and more honest than it sounds.

This is how it works.

## The Architecture: Quote → Sign → Verify → Record

The three-step minting flow isn't a security theater add-on — it's the whole point. The order matters, and it's *why* it matters:

1. **Quote** — Server prices the tiers server-side. Fetch the current SOL/USD rate from Pyth and compute every donor's fee in real lamports.
2. **Sign** — User's own wallet signs one transaction containing both the asset creation and donation transfer. The user sees a single approval for both.
3. **Verify** — Server re-reads the asset off the chain. Only record it if the chain confirms: owned by the session wallet, frozen as soulbound, not burned.

This is the security property. A malicious client cannot trick your server into recording a mint that doesn't exist. A phishing wallet cannot intercept the donation. And because nothing is recorded until verification, a network outage or closed tab doesn't create an orphaned asset in your database.

## What "Soulbound" Actually Means

"Soulbound" is NFT marketing speak for "locked in your wallet forever." At the instruction level, it means something specific: a Metaplex Core `PermanentFreezeDelegate` with `authority: { type: 'None' }`. Nobody can ever thaw it — not the user, not Giftro, not a future owner.

Here's the thing: Giftro doesn't take that on faith.

When you submit an asset ID claiming you just minted, the server calls DAS's `getAsset` and verifies the freeze state directly. The asset ID is entirely the client's choice, so you could theoretically mint a boring transferable NFT and point us at it hoping we'd rubber-stamp it as soulbound. We don't.

```typescript
// das.ts: The verification logic
function isSoulbound(asset: DasAsset): boolean {
  const plugins = asset.plugins
  if (!plugins || typeof plugins !== 'object') return false

  const freeze = (plugins as Record<string, unknown>)['permanent_freeze_delegate']
    ?? (plugins as Record<string, unknown>)['permanentFreezeDelegate']

  if (!freeze || typeof freeze !== 'object') return false
  const data = (freeze as { data?: { frozen?: unknown } }).data
  return data?.frozen === true
}
```

The indexer casing is inconsistent, so we check both spellings. But the verification is unambiguous: if the `PermanentFreezeDelegate` plugin is missing, or frozen is false, the claim fails.

## One Transaction, Both Operations

The Solana transaction contains exactly two instructions:

1. `create()` — Mint the Metaplex Core asset with the soulbound freeze baked in.
2. `transferSol()` — Send the donation to the treasury wallet (or skip it if the donation is zero).

They're in the same transaction, signed once. This is why there's no server keypair in this flow: the user's wallet *is* the authority minting the asset. We don't co-sign, we don't hold a hot key, we don't even see the secret.

And it's deliberate that there's no collection. Minting into a Metaplex Core collection requires the collection's update authority to co-sign, and that would mean a server-held keypair. We don't do that, so every asset is standalone. The tradeoff is worth the custody property.

## The Metadata URL Trap

Here's where a lot of projects fail: the asset stores its metadata URI permanently. Giftro profiles are renamable — claim `alice`, an admin might move it to a new handle for an org, and `alice` gets renamed to `alice-original`. That's fine for a profile.

It's catastrophic for an NFT if you keyed its metadata URL by handle.

We key it by profile ID instead: `/api/metadata/:id.json`. The asset created from profile ID 42 will always look for metadata at that path, even if the handle changes three times.

This also powers "self-healing." If you land on your own unminted profile, the server asks DAS: "Does this wallet own any assets for this profile?" using nothing but the profile ID and the metadata path. It doesn't need an asset ID, doesn't need you to remember a signature, doesn't require the tab to stay open. Mint a profile on your phone, close it, open the site on desktop a week later — the mint finds itself.

## The RPC Key Trap Nobody Sees

This one is sneaky. Giftro uses two Solana RPC endpoints. Not because we're paranoid, but because they have opposite security requirements:

- `SOLANA_PUBLIC_RPC_URL` — Handed to browsers. Used for sending transactions. Origin-gated to giftro.fun at the provider level (Helius) so it can't be stolen and reused.
- `SOLANA_RPC_URL` — Server-side secret. Must support DAS's `getAsset` method. The public `api.*.solana.com` endpoints don't have DAS, so a verification fails with `NOT_FOUND` against them.

Now the trap: `getHealth` succeeds through an origin gate. So if you accidentally use an origin-gated key on the server, `getHealth` returns 200, smoke tests pass, and every mint verification silently fails with "asset not indexed yet." The logs read like a temporary indexer lag. It's not. It's a broken configuration.

We could call `getHealth` lazily, but the simpler fix is: different keys. The server has one that's not gated, the browser has one that is. The gate isn't secrecy — the rate limit is. But it keeps the browser key from being reused on a attacker's server, and the server key from being gated and thus unusable for the purpose it exists for.

## Integer Cents, Not Dollars

Every donation is stored and computed in cents. No floating point ever touches a real transaction. This matters because `0.1 + 0.2 !== 0.3` in JavaScript, and a minting flow is exactly the wrong place to discover it.

```typescript
// donation.ts: The in-memory representation
export const DONATION_TIERS: readonly DonationTier[] = [
  { cents: 100, label: '$1', blurb: 'the default — covers a giftro' },
  { cents: 500, label: '$5', blurb: 'covers a few other people too' },
  { cents: 1000, label: '$10', blurb: 'genuinely helps' },
]
```

When converting cents to lamports, the rounding goes *up*. A sub-lamport remainder is worthless to anyone, and rounding a donation down to save dust would be the wrong direction to be imprecise in. So if 100 cents buys 1.00001 lamports, you send 2.

## No Server Keypair, No Minting Stack on the Sheet

The one piece of Giftro that sees crypto is `src/lib/mint/transaction.ts` — Umi plus the Metaplex Core client, a ~370 kB chunk of code and dependencies. That's a lot to ship to someone who's just reading a public profile and has no intention of minting.

It arrives lazily, behind `React.lazy()` and a dynamic `import()`. The sheet is `client:load`, meaning every visitor gets it in the initial HTML for social-media embeds. But the minting stack? It only downloads when someone clicks MINT, and only evaluates after the Suspense boundary resolves.

The result is simple: a reader sees the sheet instantly. A minter waits for the wallet stack and the Solana client to arrive, then signs and sends. But if you're just here to read, you've never paid the cost.

## Why This Matters

The usual web3 pattern is: app holds a hot key, app approves every transaction, user trusts the app. It's convenient and centralized and terrible if the app gets hacked.

Giftro's pattern is: user signs with their own wallet, server only watches the chain, trust is in the code (open source) and the math (immutable ledger). The server is a bystander that records facts, not an authority that creates them.

You can verify every mint yourself. The metadata is stored at a predictable path. The asset is in your wallet, frozen, yours forever. No special access needed.

That's what honest web3 looks like: your private keys never leave your device, the server never sees the code that touches them, and verification is built into the flow from the start.
