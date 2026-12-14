// The server half of a SOL payment: what counts as proof.
//
// Every case is a shape the RPC can return, so the fetch is stubbed. The point
// of the suite is that a signature alone proves nothing -- the payer, the
// recipient and the amount are all read from the transaction.

import { describe, expect, it } from 'vitest'
import { isLikelySignature, verifySolTransfer } from '../../src/lib/payments/solana'

const PAYER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const TREASURY = 'ARMfZBQW1ThM8GRbpSaiqBbwHpCW7JXfSrR65ivFEzWm'
const OTHER = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const SIGNATURE = '2'.repeat(88)
const RPC = 'https://rpc.example.test'

type TransferInstruction = {
  program: string
  programId: string
  parsed: { type: string; info: { source: string; destination: string; lamports: number } }
}

type Fixture = {
  signature?: string
  payer?: string
  recipient?: string
  lamports?: number
  err?: unknown
  transfers?: TransferInstruction[]
  result?: unknown
}

const transfer = (source: string, destination: string, lamports: number): TransferInstruction => ({
  program: 'system',
  programId: '11111111111111111111111111111111',
  parsed: { type: 'transfer', info: { source, destination, lamports } },
})

function rpcFetch(fixture: Fixture = {}): typeof fetch {
  const payer = fixture.payer ?? PAYER
  const recipient = fixture.recipient ?? TREASURY
  const signature = fixture.signature ?? SIGNATURE
  const transfers = fixture.transfers ?? [
    transfer(payer, recipient, fixture.lamports ?? 50_000_000),
  ]

  return (async (_url: unknown, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body ?? '{}')) as { id?: string }
    const result =
      fixture.result !== undefined
        ? fixture.result
        : {
            slot: 42,
            blockTime: 1_800_000_000,
            meta: { err: fixture.err ?? null, innerInstructions: [] },
            transaction: {
              signatures: [signature],
              message: {
                accountKeys: [
                  { pubkey: payer, signer: true, writable: true },
                  { pubkey: recipient, signer: false, writable: true },
                ],
                header: { numRequiredSignatures: 1 },
                instructions: transfers,
              },
            },
          }

    return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as unknown as typeof fetch
}

const verify = (
  fetchImpl: typeof fetch,
  overrides: Partial<Parameters<typeof verifySolTransfer>[0]> = {},
) =>
  verifySolTransfer(
    {
      rpcUrl: RPC,
      signature: SIGNATURE,
      expectedPayer: PAYER,
      expectedRecipient: TREASURY,
      minimumLamports: 50_000_000,
      ...overrides,
    },
    fetchImpl,
  )

describe('isLikelySignature', () => {
  it('accepts base58 of a plausible length and refuses the rest', () => {
    expect(isLikelySignature(SIGNATURE)).toBe(true)
    expect(isLikelySignature('short')).toBe(false)
    expect(isLikelySignature('0'.repeat(88))).toBe(false) // 0 is not base58
    expect(isLikelySignature('2'.repeat(200))).toBe(false)
  })
})

describe('verifySolTransfer', () => {
  it('accepts a confirmed transfer from the payer to the treasury', async () => {
    expect(await verify(rpcFetch())).toEqual({
      ok: true,
      lamports: 50_000_000,
      slot: 42,
      blockTime: 1_800_000_000,
    })
  })

  it('sums several transfers to the treasury', async () => {
    const fetchImpl = rpcFetch({
      transfers: [transfer(PAYER, TREASURY, 20_000_000), transfer(PAYER, TREASURY, 30_000_000)],
    })
    expect(await verify(fetchImpl)).toMatchObject({ ok: true, lamports: 50_000_000 })
  })

  it('accepts overpayment -- paying more is the payer choice', async () => {
    expect(await verify(rpcFetch({ lamports: 60_000_000 }))).toMatchObject({ ok: true })
  })

  it('refuses a transfer to somebody else', async () => {
    expect(await verify(rpcFetch({ recipient: OTHER }))).toEqual({
      ok: false,
      reason: 'WRONG_RECIPIENT',
    })
  })

  it('refuses an underpayment even when the recipient is right', async () => {
    expect(await verify(rpcFetch({ lamports: 49_999_999 }))).toEqual({
      ok: false,
      reason: 'UNDERPAID',
    })
  })

  it('refuses a transaction the expected payer did not sign', async () => {
    expect(
      await verify(
        rpcFetch({
          payer: OTHER,
          transfers: [transfer(OTHER, TREASURY, 50_000_000)],
          signature: SIGNATURE,
        }),
      ),
    ).toEqual({ ok: false, reason: 'WRONG_PAYER' })
  })

  it('refuses a signed transaction with no transfer from the payer', async () => {
    expect(await verify(rpcFetch({ transfers: [] }))).toEqual({
      ok: false,
      reason: 'NO_TRANSFER',
    })
    // A transfer from somebody else is not the payer's.
    expect(await verify(rpcFetch({ transfers: [transfer(OTHER, TREASURY, 50_000_000)] }))).toEqual({
      ok: false,
      reason: 'NO_TRANSFER',
    })
  })

  it('refuses a transaction that failed on-chain', async () => {
    expect(await verify(rpcFetch({ err: { InstructionError: [0, 'Custom'] } }))).toEqual({
      ok: false,
      reason: 'FAILED',
    })
  })

  it('reports an unknown signature as not found, not as a bad payment', async () => {
    expect(await verify(rpcFetch({ result: null }))).toEqual({ ok: false, reason: 'NOT_FOUND' })
  })

  it('reports a transport failure as unavailable', async () => {
    const failing = (async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch
    expect(await verify(failing)).toEqual({ ok: false, reason: 'RPC_UNAVAILABLE' })
  })

  it('refuses a transaction carrying a different signature', async () => {
    expect(await verify(rpcFetch({ signature: '3'.repeat(88) }))).toEqual({
      ok: false,
      reason: 'MALFORMED',
    })
  })

  it('refuses nonsense before spending an RPC call', async () => {
    let called = false
    const spy = (async () => {
      called = true
      return new Response('{}')
    }) as unknown as typeof fetch

    expect(await verify(spy, { signature: 'nope' })).toEqual({ ok: false, reason: 'MALFORMED' })
    expect(await verify(spy, { minimumLamports: 0 })).toEqual({ ok: false, reason: 'MALFORMED' })
    expect(called).toBe(false)
  })
})
