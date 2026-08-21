/**
 * Building and sending the mint. Browser only — this is the one module in the
 * mint stack that talks to a chain directly, and it does so with the user's own
 * wallet as the signer. There is no server keypair anywhere in this flow.
 *
 * **One transaction, one signature.** The asset creation and the donation
 * transfer are appended to the same `transactionBuilder`, so the wallet shows a
 * single approval covering both. Splitting them would mean two prompts and a
 * genuinely bad failure mode — a donation that lands while the mint fails, or a
 * mint that lands while the donation is rejected, with nothing to reconcile
 * them.
 *
 * Import cost is the reason this is loaded lazily by `MintDialog`: Umi plus the
 * Core client is a large dependency, the sheet is server-rendered (`client:load`,
 * see CLAUDE.md), and nobody who is only reading a profile should pay to
 * download a minting stack. Nothing here may be imported from a module that the
 * Worker's SSR graph reaches.
 */

import '../wallet/buffer-global'

import { create, mplCore } from '@metaplex-foundation/mpl-core'
import { transferSol } from '@metaplex-foundation/mpl-toolbox'
import { generateSigner, publicKey, sol, transactionBuilder } from '@metaplex-foundation/umi'
import { base58 } from '@metaplex-foundation/umi/serializers'
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults'
import { walletAdapterIdentity } from '@metaplex-foundation/umi-signer-wallet-adapters'
import type { TransactionSigner } from '../../hooks/useWalletSession'
import { LAMPORTS_PER_SOL } from './price'
import type { PublicMintConfig } from './config'

export type MintInput = {
  config: PublicMintConfig
  /**
   * The connected wallet, which signs and pays — from `useWalletSession`, so
   * an embedded (Privy) wallet works here exactly as an extension does.
   */
  signer: TransactionSigner
  /** Shown as the asset's name — the profile's display name. */
  name: string
  /** Where the metadata lives. Keyed by profile id, so a rename cannot break it. */
  uri: string
  /** What to send the treasury. `0` skips the transfer instruction entirely. */
  donationLamports: number
}

export type MintOutcome = {
  /** The Core asset address. */
  asset: string
  signature: string
}

/**
 * Signs and sends. Throws on rejection or failure — the caller turns that into
 * a message, since only it knows whether the user is in a dialog or a wizard.
 */
export async function mintCharacterSheet(input: MintInput): Promise<MintOutcome> {
  const umi = createUmi(input.config.rpcUrl)
    .use(mplCore())
    // `walletAdapterIdentity` takes a structural shape, not the adapter class
    // — publicKey plus the sign methods — which is exactly what
    // `TransactionSigner` is, and why the embedded wallet can satisfy it.
    .use(walletAdapterIdentity(input.signer))

  // The asset address is a fresh keypair that signs its own creation and is
  // then discarded. It is not an account anybody keeps — after this transaction
  // the asset is controlled by its owner, not by this signer.
  const asset = generateSigner(umi)

  // No `collection` here, deliberately — see `config.ts`. `createV2` types the
  // creation `authority` as a *Signer*, and minting into a collection requires
  // that signer to be the collection's update authority. Attaching one would
  // therefore mean a server-side hot keypair co-signing every mint, which is
  // the custody this whole flow is built to avoid. Assets are standalone until
  // that trade is worth making.
  let builder = transactionBuilder().add(
    create(umi, {
      asset,
      name: input.name,
      uri: input.uri,
      plugins: [
        {
          // The soulbound property itself. `authority: None` means nobody —
          // not us, not the owner — can ever thaw it, which is what makes the
          // claim honest rather than a promise we could quietly break.
          type: 'PermanentFreezeDelegate',
          frozen: true,
          authority: { type: 'None' },
        },
      ],
    }),
  )

  if (input.donationLamports > 0) {
    builder = builder.add(
      transferSol(umi, {
        destination: publicKey(input.config.treasury),
        amount: sol(input.donationLamports / LAMPORTS_PER_SOL),
      }),
    )
  }

  const result = await builder.sendAndConfirm(umi, {
    confirm: { commitment: 'confirmed' },
  })

  return {
    asset: asset.publicKey.toString(),
    // Umi returns the signature as raw bytes; explorers and our own API's body
    // validator both want base58. Its own serializer does it, which beats
    // taking a dependency — or hand-rolling one — to format a single string.
    signature: base58.deserialize(result.signature)[0],
  }
}
