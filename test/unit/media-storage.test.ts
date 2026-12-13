// Key derivation is the security-relevant half of media storage: the public
// route serves exactly the keys isMediaKey accepts, so what it rejects matters
// as much as what it accepts.

import { describe, expect, it } from 'vitest'
import {
  contentHash,
  isMediaKey,
  mediaKey,
  mediaUrl,
  MEDIA_CACHE_CONTROL,
} from '../../src/lib/storage/media'

const GIF_BYTES = new TextEncoder().encode('GIF89a-content')
const OTHER_BYTES = new TextEncoder().encode('GIF89a-other')

describe('contentHash', () => {
  it('is deterministic, short, and differs with the bytes', async () => {
    const hash = await contentHash(GIF_BYTES)
    expect(hash).toMatch(/^[0-9a-f]{32}$/)
    expect(await contentHash(GIF_BYTES)).toBe(hash)
    expect(await contentHash(OTHER_BYTES)).not.toBe(hash)
  })

  it('accepts an ArrayBuffer as well as a view', async () => {
    const buffer = GIF_BYTES.buffer.slice(0) as ArrayBuffer
    expect(await contentHash(buffer)).toBe(await contentHash(GIF_BYTES))
  })
})

describe('mediaKey', () => {
  it('is per profile, per kind, content-addressed and matches the served shape', async () => {
    const key = await mediaKey({
      handle: 'niraj',
      kind: 'banner',
      mime: 'image/gif',
      bytes: GIF_BYTES,
    })

    expect(key).toMatch(/^profiles\/niraj\/banner-[0-9a-f]{32}\.gif$/)
    expect(isMediaKey(key)).toBe(true)
  })

  it('is stable for identical bytes, so a re-upload overwrites itself', async () => {
    const input = { handle: 'niraj', kind: 'banner' as const, mime: 'image/gif' as const, bytes: GIF_BYTES }
    expect(await mediaKey(input)).toBe(await mediaKey(input))
  })
})

describe('isMediaKey', () => {
  const valid = 'profiles/niraj/banner-0123456789abcdef0123456789abcdef.gif'

  it('accepts every extension the upload validator can produce', () => {
    for (const extension of ['gif', 'png', 'jpg', 'webp']) {
      expect(isMediaKey(valid.replace('.gif', `.${extension}`))).toBe(true)
    }
  })

  it('rejects paths that are not an upload key', () => {
    expect(isMediaKey('')).toBe(false)
    expect(isMediaKey('profiles/niraj/banner-../../secret.gif')).toBe(false)
    expect(isMediaKey('profiles/niraj/secret-0123456789abcdef0123456789abcdef.gif')).toBe(false)
    expect(isMediaKey('profiles/niraj/banner-0123456789abcdef0123456789abcdef.svg')).toBe(false)
    expect(isMediaKey('profiles/NIRAJ/banner-0123456789abcdef0123456789abcdef.gif')).toBe(false)
    expect(isMediaKey('other/niraj/banner-0123456789abcdef0123456789abcdef.gif')).toBe(false)
  })

  it('accepts the avatar kind the identity form uploads', () => {
    expect(isMediaKey('profiles/niraj/avatar-0123456789abcdef0123456789abcdef.png')).toBe(true)
  })
})

describe('mediaUrl', () => {
  it('is absolute and slash-safe, since it is copied into READMEs', () => {
    expect(mediaUrl('profiles/niraj/banner-x.gif', 'https://giftro.fun')).toBe(
      'https://giftro.fun/media/profiles/niraj/banner-x.gif',
    )
    expect(mediaUrl('profiles/niraj/banner-x.gif', 'http://localhost:4321/')).toBe(
      'http://localhost:4321/media/profiles/niraj/banner-x.gif',
    )
  })

  it('serves keys immutably, which the content hash is what makes honest', () => {
    expect(MEDIA_CACHE_CONTROL).toContain('immutable')
  })
})
