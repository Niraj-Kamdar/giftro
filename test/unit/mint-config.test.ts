/**
 * Reading the mint config out of the environment. Every case here is one where
 * being wrong points real money at the wrong place — or, in the System Program
 * case, at a place the transaction cannot pay at all.
 */

import { describe, expect, it } from 'vitest'
import { mintConfigFromEnv, publicMintConfig } from '../../src/lib/mint/config'

const TREASURY = 'GrDCRuWGk2jEjgUK2TaLFcjz8G7MX7qpozdtTqvQGTNP'

const VALID = {
  SOLANA_CLUSTER: 'devnet',
  SOLANA_RPC_URL: 'https://devnet.example.com/?api-key=secret',
  GIFTRO_TREASURY: TREASURY,
}

describe('mintConfigFromEnv', () => {
  it('reads a complete devnet config', () => {
    expect(mintConfigFromEnv(VALID)).toEqual({
      cluster: 'devnet',
      rpcUrl: 'https://devnet.example.com/?api-key=secret',
      // Unset, so the cluster's own endpoint stands in.
      publicRpcUrl: 'https://api.devnet.solana.com',
      treasury: TREASURY,
      collection: null,
      // Unset here; the price sources degrade rather than fail closed.
      priceKeys: { pyth: undefined, coingecko: undefined },
    })
  })

  it('reads the price-source keys, treating blank as absent', () => {
    expect(
      mintConfigFromEnv({ ...VALID, PYTH_API_KEY: ' pyth-key ', COINGECKO_API_KEY: '  ' })
        ?.priceKeys,
    ).toEqual({ pyth: 'pyth-key', coingecko: undefined })
  })

  it('still configures minting with no price keys at all', () => {
    // They are credentials for an upstream, not part of where minting points.
    // An unkeyed deployment quotes off CoinGecko's anonymous tier.
    expect(mintConfigFromEnv(VALID)).not.toBeNull()
  })

  it('refuses the System Program as a treasury', () => {
    // Not merely a burn hole: the runtime demotes accounts invoked as programs
    // to read-only, and every mint invokes the System Program — so a donation
    // to it cannot simulate. Fail closed rather than ship a broken mint button.
    expect(
      mintConfigFromEnv({ ...VALID, GIFTRO_TREASURY: '11111111111111111111111111111111' }),
    ).toBeNull()
  })

  it('refuses a missing or malformed treasury', () => {
    expect(mintConfigFromEnv({ ...VALID, GIFTRO_TREASURY: '' })).toBeNull()
    expect(mintConfigFromEnv({ ...VALID, GIFTRO_TREASURY: undefined })).toBeNull()
    expect(mintConfigFromEnv({ ...VALID, GIFTRO_TREASURY: 'not an address' })).toBeNull()
  })

  it('refuses a cluster nobody chose', () => {
    expect(mintConfigFromEnv({ ...VALID, SOLANA_CLUSTER: '' })).toBeNull()
    expect(mintConfigFromEnv({ ...VALID, SOLANA_CLUSTER: 'testnet' })).toBeNull()
  })

  it('refuses to downgrade either RPC URL to http', () => {
    expect(mintConfigFromEnv({ ...VALID, SOLANA_RPC_URL: 'http://devnet.example.com' })).toBeNull()
    expect(
      mintConfigFromEnv({ ...VALID, SOLANA_PUBLIC_RPC_URL: 'http://devnet.example.com' }),
    ).toBeNull()
  })

  it('ignores a collection that is not an address', () => {
    expect(mintConfigFromEnv({ ...VALID, GIFTRO_COLLECTION: 'soon' })?.collection).toBeNull()
  })
})

describe('publicMintConfig', () => {
  it('hands the browser the public RPC and never ours', () => {
    const config = mintConfigFromEnv({
      ...VALID,
      SOLANA_PUBLIC_RPC_URL: 'https://public.example.com',
    })!

    expect(publicMintConfig(config)).toEqual({
      cluster: 'devnet',
      rpcUrl: 'https://public.example.com',
      treasury: TREASURY,
      collection: null,
    })
    expect(JSON.stringify(publicMintConfig(config))).not.toContain('api-key')
  })
})
