// The bytes decide what an upload is; the declared MIME only gets to agree.
// Every case here is a pure function over a small Uint8Array, so the formats
// are represented by their signatures rather than by real images.

import { describe, expect, it } from 'vitest'
import {
  MAX_UPLOAD_BYTES,
  extensionFor,
  sniffImageMime,
  validateImageUpload,
} from '../../src/lib/validation/upload'

const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x00])
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00])
const WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
])

describe('sniffImageMime', () => {
  it('recognises each format from its magic bytes', () => {
    expect(sniffImageMime(GIF)).toBe('image/gif')
    expect(sniffImageMime(PNG)).toBe('image/png')
    expect(sniffImageMime(JPEG)).toBe('image/jpeg')
    expect(sniffImageMime(WEBP)).toBe('image/webp')
  })

  it('rejects a RIFF container that is not WebP', () => {
    // WAV shares the RIFF header; the four bytes at offset 8 are the tell.
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45])
    expect(sniffImageMime(wav)).toBeNull()
  })

  it('rejects text, HTML and empty input', () => {
    expect(sniffImageMime(new TextEncoder().encode('<svg onload="x()">'))).toBeNull()
    expect(sniffImageMime(new Uint8Array())).toBeNull()
  })
})

describe('validateImageUpload', () => {
  it('accepts a matching declared type and names the extension', () => {
    const result = validateImageUpload({ bytes: PNG, declaredType: 'image/png' })
    expect(result).toEqual({ ok: true, mime: 'image/png', extension: 'png', size: PNG.length })
    expect(extensionFor('image/jpeg')).toBe('jpg')
  })

  it('trusts the bytes when the client declares nothing', () => {
    const result = validateImageUpload({ bytes: GIF, declaredType: '' })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.mime).toBe('image/gif')
  })

  it('rejects a declared type that disagrees with the bytes', () => {
    // The important case: PNG bytes offered as a GIF. Storing them as a GIF
    // would make the served file lie to everything that reads it.
    const result = validateImageUpload({ bytes: PNG, declaredType: 'image/gif' })
    expect(result).toEqual({ ok: false, errors: [{ field: 'file', reason: 'TYPE_MISMATCH' }] })
  })

  it('rejects an empty file', () => {
    const result = validateImageUpload({ bytes: new Uint8Array(), declaredType: 'image/gif' })
    expect(result).toEqual({ ok: false, errors: [{ field: 'file', reason: 'EMPTY' }] })
  })

  it('rejects unknown bytes even when the declared type is allowed', () => {
    const result = validateImageUpload({
      bytes: new TextEncoder().encode('not an image'),
      declaredType: 'image/png',
    })
    expect(result).toEqual({ ok: false, errors: [{ field: 'file', reason: 'UNSUPPORTED_TYPE' }] })
  })

  it('rejects anything over the cap, and accepts exactly the cap', () => {
    const atCap = new Uint8Array(MAX_UPLOAD_BYTES)
    atCap.set(GIF)
    expect(validateImageUpload({ bytes: atCap, declaredType: 'image/gif' }).ok).toBe(true)

    const over = new Uint8Array(MAX_UPLOAD_BYTES + 1)
    over.set(GIF)
    const result = validateImageUpload({ bytes: over, declaredType: 'image/gif' })
    expect(result).toEqual({ ok: false, errors: [{ field: 'file', reason: 'TOO_LARGE' }] })
  })
})
