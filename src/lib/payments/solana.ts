/**
 * Verifying a SOL transfer that a browser claims it made.
 *
 * This is the server half of "the user's own wallet signs": the client builds
 * and sends the transfer, and then has to prove it, because a request body is
 * worth nothing on its own. Anyone can paste a signature, name somebody else's
 * transaction, or send one lamport. So the answer comes from the chain:
 *
 *   1. `getTransaction` for that exact signature, parsed.
 *   2. It must have succeeded (`meta.err` null) and the signature must be the
 *      one the transaction carries.
 *   3. The expected payer must be a signer.
 *   4. The system transfers from that payer to the expected recipient must add
 *      up to at least the expected lamports.
 *
 * At least, not exactly: paying more is the payer's choice and harms nobody,
 * while paying less must never buy the same thing. Replay is not this module's
 * job -- one signature can only ever be true once, and the receipt table's
 * primary key is what enforces that across purchases.
 *
 * Only System Program transfers count. That is exactly what our client builds
 * (`SystemProgram.transfer`), and accepting arbitrary programs that happen to
 * move lamports would mean trusting their accounting.
 */

const SYSTEM_PROGRAM = '11111111111111111111111111111111'

/** Same cheap shape check the mint body uses: base58 of 64 bytes. */
const BASE58_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,96}$/

export type TransferFailure =
  | 'NOT_FOUND'
  | 'FAILED'
  | 'WRONG_PAYER'
  | 'NO_TRANSFER'
  | 'WRONG_RECIPIENT'
  | 'UNDERPAID'
  | 'MALFORMED'
  | 'RPC_UNAVAILABLE'

export type TransferVerification =
  | { ok: true; lamports: number; slot: number; blockTime: number | null }
  | { ok: false; reason: TransferFailure }

type ParsedAccountKey = string | { pubkey?: unknown; signer?: unknown }

type ParsedInstruction = {
  program?: unknown
  programId?: unknown
  parsed?: {
    type?: unknown
    info?: { source?: unknown; destination?: unknown; lamports?: unknown }
  }
}

type ParsedTransaction = {
  slot?: unknown
  blockTime?: unknown
  meta?: {
    err?: unknown
    innerInstructions?: Array<{ instructions?: ParsedInstruction[] }> | null
  } | null
  transaction?: {
    signatures?: unknown
    message?: {
      accountKeys?: unknown
      header?: { numRequiredSignatures?: unknown }
      instructions?: unknown
    }
  }
}

export function isLikelySignature(value: string): boolean {
  return BASE58_SIGNATURE.test(value)
}

type RpcOutcome =
  | { ok: true; result: ParsedTransaction }
  | { ok: false; reason: 'RPC_UNAVAILABLE' | 'NOT_FOUND' | 'MALFORMED' }

async function getTransaction(
  rpcUrl: string,
  signature: string,
  fetchImpl: typeof fetch,
): Promise<RpcOutcome> {
  let payload: unknown
  try {
    const response = await fetchImpl(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'giftro-payment',
        method: 'getTransaction',
        params: [
          signature,
          { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 },
        ],
      }),
    })
    if (!response.ok) return { ok: false, reason: 'RPC_UNAVAILABLE' }
    payload = await response.json()
  } catch {
    // Network failure, DNS, timeout: the caller retries, it does not conclude.
    return { ok: false, reason: 'RPC_UNAVAILABLE' }
  }

  const body = payload as { result?: ParsedTransaction | null; error?: unknown }
  if (body?.error) return { ok: false, reason: 'MALFORMED' }
  // A null result is a settled "the node has not seen this signature" -- usually
  // because it is not confirmed yet, so callers treat it as retryable.
  if (body?.result == null) return { ok: false, reason: 'NOT_FOUND' }
  return { ok: true, result: body.result }
}

/** Account keys are objects under jsonParsed; strings are handled from the header. */
function signers(keys: ParsedAccountKey[], numRequiredSignatures: number): Set<string> {
  const set = new Set<string>()
  keys.forEach((key, index) => {
    if (typeof key === 'string') {
      if (index < numRequiredSignatures) set.add(key)
      return
    }
    if (key && typeof key === 'object' && key.signer === true && typeof key.pubkey === 'string') {
      set.add(key.pubkey)
    }
  })
  return set
}

/**
 * Every parsed system transfer in the transaction, top-level and inner. Inner
 * instructions are included because a transfer made through a program is still
 * a transfer; the program's own accounting is not trusted, the System Program
 * instruction it emitted is.
 */
function systemTransfers(
  raw: ParsedTransaction,
): { source: string; destination: string; lamports: number }[] {
  const message = raw.transaction?.message
  const topLevel = Array.isArray(message?.instructions)
    ? (message!.instructions as ParsedInstruction[])
    : []

  const inner: ParsedInstruction[] = []
  for (const group of raw.meta?.innerInstructions ?? []) {
    if (Array.isArray(group?.instructions)) inner.push(...group.instructions)
  }

  const transfers: { source: string; destination: string; lamports: number }[] = []
  for (const instruction of [...topLevel, ...inner]) {
    const isSystem =
      instruction?.program === 'system' ||
      instruction?.programId === SYSTEM_PROGRAM ||
      instruction?.programId === 'system'
    if (!isSystem) continue
    if (instruction.parsed?.type !== 'transfer') continue

    const info = instruction.parsed.info
    if (
      typeof info?.source === 'string' &&
      typeof info.destination === 'string' &&
      typeof info.lamports === 'number' &&
      Number.isSafeInteger(info.lamports) &&
      info.lamports > 0
    ) {
      transfers.push({
        source: info.source,
        destination: info.destination,
        lamports: info.lamports,
      })
    }
  }
  return transfers
}

export type VerifyTransferInput = {
  /** Server-side RPC. Must be the keyed endpoint, never the public one. */
  rpcUrl: string
  signature: string
  /** The authenticated session wallet -- never a body field. */
  expectedPayer: string
  /** The treasury the server knows independently of the client. */
  expectedRecipient: string
  /** The quote's lamports. Paying less is not the same purchase. */
  minimumLamports: number
}

/**
 * `fetchImpl` is injected for the same reason it is in `das.ts`: every branch
 * below is a response shape, and none of them should need a network to test.
 */
export async function verifySolTransfer(
  input: VerifyTransferInput,
  fetchImpl: typeof fetch = fetch,
): Promise<TransferVerification> {
  if (!isLikelySignature(input.signature)) return { ok: false, reason: 'MALFORMED' }
  if (!Number.isSafeInteger(input.minimumLamports) || input.minimumLamports <= 0) {
    return { ok: false, reason: 'MALFORMED' }
  }

  const fetched = await getTransaction(input.rpcUrl, input.signature, fetchImpl)
  if (!fetched.ok) return { ok: false, reason: fetched.reason }

  const raw = fetched.result
  if (!raw.transaction || typeof raw.transaction !== 'object') {
    return { ok: false, reason: 'MALFORMED' }
  }
  // No meta is not "no error": a confirmed transaction always carries one, and
  // treating a missing one as success would accept a transaction whose outcome
  // we never actually saw.
  if (!raw.meta) return { ok: false, reason: 'MALFORMED' }
  if (raw.meta.err) return { ok: false, reason: 'FAILED' }

  const signatures = raw.transaction.signatures
  if (!Array.isArray(signatures) || signatures[0] !== input.signature) {
    return { ok: false, reason: 'MALFORMED' }
  }

  const keys = raw.transaction.message?.accountKeys
  if (!Array.isArray(keys) || keys.length === 0) return { ok: false, reason: 'MALFORMED' }

  const required = raw.transaction.message?.header?.numRequiredSignatures
  const payerSigned = signers(
    keys as ParsedAccountKey[],
    typeof required === 'number' ? required : 1,
  ).has(input.expectedPayer)
  if (!payerSigned) return { ok: false, reason: 'WRONG_PAYER' }

  const transfers = systemTransfers(raw)
  const fromPayer = transfers.filter((transfer) => transfer.source === input.expectedPayer)
  if (fromPayer.length === 0) return { ok: false, reason: 'NO_TRANSFER' }

  const toTreasury = fromPayer.filter(
    (transfer) => transfer.destination === input.expectedRecipient,
  )
  if (toTreasury.length === 0) return { ok: false, reason: 'WRONG_RECIPIENT' }

  const lamports = toTreasury.reduce((sum, transfer) => sum + transfer.lamports, 0)
  if (lamports < input.minimumLamports) return { ok: false, reason: 'UNDERPAID' }

  return {
    ok: true,
    lamports,
    slot: typeof raw.slot === 'number' ? raw.slot : 0,
    blockTime: typeof raw.blockTime === 'number' ? raw.blockTime : null,
  }
}
