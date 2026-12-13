#!/usr/bin/env bun
// X-112: one live devnet DAS smoke, outside the test suite on purpose.
//
// `test/integration/mint-api.test.ts` and `test/unit/mint-das.test.ts` cover
// every branch against a stubbed DAS. What a stub cannot prove is that the
// *configured* endpoint answers DAS at all -- the production failure that
// motivated this was a key that answered `getHealth` with 200 and every DAS
// method with 401 (docs/deployment.md, "Two Helius keys, not one").
//
// It skips when SOLANA_RPC_URL is absent, which is the CI case, and does not
// fall back to the public devnet endpoint because that one does not answer DAS
// and the failure would be about the endpoint, not the deployment.
//
//   bun scripts/smoke/mint-devnet.mjs
//
// Exit codes: 0 answered (or skipped), 1 configured but not answering.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '../..')

/** One KEY=value from `.dev.vars`, without ever logging it. */
function devVarsValue(key) {
  const file = join(ROOT, '.dev.vars')
  if (!existsSync(file)) return ''

  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const equals = trimmed.indexOf('=')
    if (equals === -1) continue
    if (trimmed.slice(0, equals).trim() !== key) continue
    return trimmed.slice(equals + 1).trim().replace(/^["']|["']$/g, '')
  }
  return ''
}

const rpcUrl = process.env.SOLANA_RPC_URL || devVarsValue('SOLANA_RPC_URL')

if (!rpcUrl) {
  console.log('mint smoke: skipped (SOLANA_RPC_URL is not set)')
  process.exit(0)
}

// A valid base58 address; the query only has to be well-formed.
const OWNER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

function fail(message) {
  console.error(`mint smoke: FAILED - ${message}`)
  process.exit(1)
}

let response
try {
  response = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 'giftro-mint-smoke',
      method: 'getAssetsByOwner',
      params: { ownerAddress: OWNER, page: 1, limit: 10 },
    }),
    signal: AbortSignal.timeout(15_000),
  })
} catch (error) {
  fail(`could not reach the RPC (${error?.name ?? 'network error'})`)
}

if (!response.ok) {
  fail(
    `the RPC answered HTTP ${response.status}. ` +
      '401 usually means the key is wrong, expired, or origin-gated -- the Worker sends no Origin.',
  )
}

const body = await response.json()
if (body?.error) fail(`the RPC rejected getAssetsByOwner: ${body.error.message ?? 'unknown error'}`)
if (!Array.isArray(body?.result?.items)) fail('the RPC answered, but not with a DAS result')

console.log(`mint smoke: ok - getAssetsByOwner answered (${body.result.items.length} assets)`)
