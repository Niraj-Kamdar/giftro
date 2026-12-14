/**
 * The one browser-side Solana call a payment makes: build a SOL transfer to
 * the treasury, have the user's own wallet sign it, send it, wait for it to
 * confirm, and hand back the signature.
 *
 * This module is imported **lazily** by `PaymentDialog` for the same reason
 * `mint/transaction.ts` is: web3.js is a real dependency and nobody reading a
 * page should download it. Nothing here is server-reachable -- it takes a
 * `TransactionSigner`, which only exists in a browser under a wallet provider.
 *
 * There is no keypair, no custody and no server involvement: the wallet the
 * person connected is the only signer, and the treasury is the address the
 * server put in its quote.
 */

import { Connection, PublicKey, SystemProgram, Transaction } from '@solana/web3.js'
import type { TransactionSigner } from '../../hooks/useWalletSession'

export type PaySolInput = {
  /** The public RPC from the server's quote -- never the keyed server one. */
  rpcUrl: string
  treasury: string
  lamports: number
  signer: TransactionSigner
}

/**
 * Throws on rejection or failure; the dialog turns that into a message, since
 * only it knows the user is looking at one. The returned signature is the
 * proof the server then verifies against the chain -- it is never trusted on
 * its own.
 */
export async function paySolTransfer(input: PaySolInput): Promise<string> {
  const connection = new Connection(input.rpcUrl, 'confirmed')
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed')

  const transaction = new Transaction()
  transaction.feePayer = input.signer.publicKey
  transaction.recentBlockhash = blockhash
  transaction.add(
    SystemProgram.transfer({
      fromPubkey: input.signer.publicKey,
      toPubkey: new PublicKey(input.treasury),
      lamports: input.lamports,
    }),
  )

  const signed = await input.signer.signTransaction(transaction)
  const signature = await connection.sendRawTransaction(signed.serialize(), {
    maxRetries: 3,
  })

  await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed')
  return signature
}
