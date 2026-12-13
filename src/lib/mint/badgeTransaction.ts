/**
 * Building and sending a badge mint. Browser only, for the same reason
 * `transaction.ts` is: this is the only part of the mint stack that talks to a
 * chain, and it does so with the org's own wallet as the signer. There is no
 * server keypair anywhere in this flow.
 *
 * **Who pays what (F-071).** The org wallet that signs is the transaction's
 * payer, so it pays the network fee and the asset account's rent (~0.003 SOL).
 * The recipient pays nothing and needs no SOL: `owner` places the finished
 * asset in their wallet, and Core's `create` does not require the owner to
 * co-sign -- only the payer/authority and the fresh asset keypair do. That is
 * what makes this sponsored issuance rather than a gift that asks the
 * recipient to fund it first.
 *
 * The asset is soulbound exactly like a minted profile: a
 * `PermanentFreezeDelegate` with `authority: None`, so nobody -- the org, the
 * recipient or Giftro -- can ever thaw it. It cannot be transferred or burned,
 * which is also why the metadata URI is permanent and keyed by badge id.
 *
 * Import cost is why this is loaded lazily by the org console: Umi plus the
 * Core client is a large dependency and a console reader should not pay for it
 * until they press MINT. Nothing here may be imported from a module the
 * Worker's SSR graph reaches.
 */

import '../wallet/buffer-global'

import { create, mplCore } from '@metaplex-foundation/mpl-core'
import { generateSigner, publicKey, transactionBuilder } from '@metaplex-foundation/umi'
import { base58 } from '@metaplex-foundation/umi/serializers'
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults'
import { walletAdapterIdentity } from '@metaplex-foundation/umi-signer-wallet-adapters'
import type { TransactionSigner } from '../../hooks/useWalletSession'
import type { PublicMintConfig } from './config'

export type BadgeMintInput = {
  config: PublicMintConfig
  /** The org's wallet: signs, pays the fee and the rent. */
  signer: TransactionSigner
  /** The template name, already capped to Core's 32-byte field. */
  name: string
  /** `/api/metadata/badge/<badgeId>.json`, keyed by badge id. */
  uri: string
  /** The recipient's wallet address. They never sign. */
  owner: string
}

export type BadgeMintOutcome = {
  /** The Core asset address. */
  asset: string
  signature: string
}

/**
 * Signs and sends. Throws on rejection or failure -- the caller turns that into
 * a message, since only it knows what the person was doing.
 */
export async function mintBadgeAsset(input: BadgeMintInput): Promise<BadgeMintOutcome> {
  const umi = createUmi(input.config.rpcUrl)
    .use(mplCore())
    .use(walletAdapterIdentity(input.signer))

  // A fresh keypair that signs its own creation and is then discarded. After
  // this transaction the asset belongs to `owner`, not to this signer.
  const asset = generateSigner(umi)

  const builder = transactionBuilder().add(
    create(umi, {
      asset,
      name: input.name,
      uri: input.uri,
      // The sponsored half: the recipient is named as owner without ever
      // being asked to sign. Omitted, Core would give the asset to the payer.
      owner: publicKey(input.owner),
      plugins: [
        {
          // The soulbound property itself. `authority: None` means nobody can
          // ever thaw it, which is what makes the claim honest rather than a
          // promise the org could quietly break.
          type: 'PermanentFreezeDelegate',
          frozen: true,
          authority: { type: 'None' },
        },
      ],
    }),
  )

  const result = await builder.sendAndConfirm(umi, {
    confirm: { commitment: 'confirmed' },
  })

  return {
    asset: asset.publicKey.toString(),
    // Umi returns raw bytes; explorers and the API body validator want base58.
    signature: base58.deserialize(result.signature)[0],
  }
}
