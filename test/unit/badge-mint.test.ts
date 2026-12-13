/**
 * The pure badge-mint helpers: the 32-byte name cap Core enforces, the POST
 * body, and the wallet-error translations. Transaction building itself is not
 * tested here for the same reason the profile's is not -- it is the one piece
 * that needs a chain.
 */

import { describe, expect, it } from 'vitest'
import {
  badgeAssetName,
  badgeMintErrorMessage,
  parseBadgeMintClaim,
} from '../../src/lib/mint/badge'
import { badgeMetadataPath, metadataPath } from '../../src/lib/mint/config'

const ASSET = 'DGNAqCCHypUq5kQhRhxXpUj5pxxSpAqiXhbcWQCyaS1v'
const SIGNATURE =
  '5j7s6NiJS3JAkvgkoc18WVAsiSaci2pxB2A6ueCJP4tprA2TFg9wSyTLeYouxPBJEMzJinENTkpA52YStRW5Dia7'

describe('badgeAssetName', () => {
  it('keeps a short name as typed', () => {
    expect(badgeAssetName('Devcon attendee')).toBe('Devcon attendee')
  })

  it('trims and falls back rather than writing an empty name', () => {
    expect(badgeAssetName('   ')).toBe('Giftro badge')
  })

  it('caps at 32 bytes, not 32 characters', () => {
    // Every one of these is two bytes in UTF-8, so 20 characters is 40 bytes
    // and must be cut earlier than a character count would.
    const name = 'É'.repeat(20)
    const result = badgeAssetName(name)
    expect(new TextEncoder().encode(result).length).toBeLessThanOrEqual(32)
    expect(result.length).toBe(16)
  })

  it('never splits a multi-byte character', () => {
    const result = badgeAssetName('A'.repeat(31) + '😀')
    expect(new TextEncoder().encode(result).length).toBeLessThanOrEqual(32)
    expect(result).toBe('A'.repeat(31))
  })
})

describe('parseBadgeMintClaim', () => {
  it('accepts an asset and a signature', () => {
    expect(parseBadgeMintClaim({ asset: ASSET, signature: SIGNATURE })).toEqual({
      ok: true,
      value: { asset: ASSET, signature: SIGNATURE },
    })
  })

  it('rejects a non-address asset', () => {
    expect(parseBadgeMintClaim({ asset: 'not-an-address', signature: SIGNATURE }).ok).toBe(false)
  })

  it('rejects a signature of the wrong length', () => {
    expect(parseBadgeMintClaim({ asset: ASSET, signature: 'short' }).ok).toBe(false)
  })

  it('rejects a body that is not an object', () => {
    expect(parseBadgeMintClaim(null).ok).toBe(false)
    expect(parseBadgeMintClaim([]).ok).toBe(false)
  })
})

describe('badgeMintErrorMessage', () => {
  it('reads a wallet rejection as a cancellation', () => {
    expect(badgeMintErrorMessage(new Error('User rejected the request'))).toContain('cancelled')
  })

  it('reads an expired blockhash as nothing charged', () => {
    expect(badgeMintErrorMessage(new Error('Blockhash not found'))).toContain('expired')
  })

  it('keeps an unknown message rather than swallowing it', () => {
    expect(badgeMintErrorMessage(new Error('something odd'))).toBe('something odd')
  })
})

describe('metadata paths', () => {
  it('keys badges by id, a segment below profiles', () => {
    expect(badgeMetadataPath('abc')).toBe('/api/metadata/badge/abc.json')
    expect(metadataPath('abc')).toBe('/api/metadata/abc.json')
    expect(badgeMetadataPath('abc')).not.toBe(metadataPath('abc'))
  })
})
