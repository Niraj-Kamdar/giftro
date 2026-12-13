// /media variants: the Images binding is optional, and every branch either
// transforms the bytes or serves the originals unchanged. The ETag has to name
// the variant, or a cached 352px portrait would answer a request for the 176px
// one (or for the original).

import { describe, expect, it } from 'vitest'
import { handleGetMedia } from '../../src/lib/api/media'
import {
  canTransform,
  mediaTransformKey,
  mediaVariant,
  parseMediaTransform,
  type ImagesBindingLike,
} from '../../src/lib/media/variants'

const KEY = 'profiles/demo/avatar-0123456789abcdef0123456789abcdef.png'
const ORIGINAL = new Uint8Array([1, 2, 3, 4])
const VARIANT = new Uint8Array([9, 9])

function r2Object(bytes = ORIGINAL, contentType = 'image/png'): R2ObjectBody {
  return {
    body: new Blob([bytes as BlobPart]).stream(),
    size: bytes.byteLength,
    httpMetadata: { contentType },
    arrayBuffer: async () => bytes.slice().buffer,
    writeHttpMetadata: (headers: Headers) => headers.set('content-type', contentType),
  } as unknown as R2ObjectBody
}

function bucketWith(object = r2Object()): R2Bucket {
  return { get: async () => object } as unknown as R2Bucket
}

function fakeImages({ fail = false } = {}): {
  binding: ImagesBindingLike
  transforms: unknown[]
  outputs: unknown[]
} {
  const transforms: unknown[] = []
  const outputs: unknown[] = []

  const binding: ImagesBindingLike = {
    input() {
      return {
        transform(options) {
          transforms.push(options)
          return this
        },
        async output(options) {
          outputs.push(options)
          if (fail) throw new Error('9412: not an image')
          return {
            contentType: () => options.format,
            image: () => new Blob([VARIANT as BlobPart]).stream(),
          }
        },
      }
    },
  }

  return { binding, transforms, outputs }
}

const get = (query = '', headers?: HeadersInit) =>
  new Request(`https://giftro.fun/media/${KEY}${query}`, { headers })

describe('parseMediaTransform', () => {
  it('is null when nothing was asked for', () => {
    expect(parseMediaTransform(new URLSearchParams())).toBeNull()
    expect(parseMediaTransform(new URLSearchParams('w=abc&format=nope'))).toBeNull()
  })

  it('reads the allowlisted fields and ignores the rest', () => {
    expect(
      parseMediaTransform(new URLSearchParams('w=100&h=50&fit=cover&format=image/webp&evil=1')),
    ).toEqual({ width: 100, height: 50, fit: 'cover', format: 'image/webp' })
  })

  it('clamps a dimension rather than trusting it', () => {
    expect(parseMediaTransform(new URLSearchParams('w=999999'))?.width).toBe(1024)
    expect(parseMediaTransform(new URLSearchParams('w=0'))).toBeNull()
  })
})

describe('mediaTransformKey', () => {
  it('is order-independent and empty for no transform', () => {
    const a = parseMediaTransform(new URLSearchParams('w=100&format=image/webp'))
    const b = parseMediaTransform(new URLSearchParams('format=image/webp&w=100'))
    expect(mediaTransformKey(a)).toBe(mediaTransformKey(b))
    expect(mediaTransformKey(a)).toBe('@w=100&format=webp')
    expect(mediaTransformKey(null)).toBe('')
  })
})

describe('mediaVariant', () => {
  it('adds a width to a relative or absolute /media URL', () => {
    expect(mediaVariant('/media/profiles/demo/avatar-abc.png')).toBe(
      '/media/profiles/demo/avatar-abc.png?w=352',
    )
    expect(mediaVariant('https://giftro.fun/media/profiles/demo/avatar-abc.png', 176)).toBe(
      'https://giftro.fun/media/profiles/demo/avatar-abc.png?w=176',
    )
  })

  it('keeps an existing query and never overwrites a width', () => {
    expect(mediaVariant('/media/a/b.png?w=64')).toBe('/media/a/b.png?w=64')
    expect(mediaVariant('/media/a/b.png?format=image/webp')).toBe(
      '/media/a/b.png?format=image%2Fwebp&w=352',
    )
  })

  it('leaves anything that is not our media alone', () => {
    expect(mediaVariant('https://cdn.example.com/a.png')).toBe('https://cdn.example.com/a.png')
    expect(mediaVariant('/icons/favicon-32.png')).toBe('/icons/favicon-32.png')
  })
})

describe('canTransform', () => {
  it('accepts raster stills and refuses animated or vector media', () => {
    expect(canTransform('image/png')).toBe(true)
    expect(canTransform('image/jpeg')).toBe(true)
    expect(canTransform('image/webp')).toBe(true)
    expect(canTransform('image/gif')).toBe(false)
    expect(canTransform('image/svg+xml')).toBe(false)
    expect(canTransform(null)).toBe(false)
  })
})

describe('GET /media with a variant', () => {
  it('serves the original untouched when no transform was asked for', async () => {
    const response = await handleGetMedia(bucketWith(), KEY, get())
    expect(response.headers.get('etag')).toBe(`"${KEY}"`)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(ORIGINAL)
  })

  it('serves the original when the binding is absent, under the variant ETag', async () => {
    const response = await handleGetMedia(bucketWith(), KEY, get('?w=100'))
    expect(response.headers.get('etag')).toBe(`"${KEY}@w=100"`)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(ORIGINAL)
  })

  it('transforms through the binding, keeping the source format by default', async () => {
    const images = fakeImages()
    const response = await handleGetMedia(bucketWith(), KEY, get('?w=100'), images.binding)

    expect(images.transforms).toEqual([{ width: 100, height: undefined, fit: undefined }])
    expect(images.outputs).toEqual([{ format: 'image/png' }])
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('etag')).toBe(`"${KEY}@w=100"`)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(VARIANT)
  })

  it('converts only when a format was named', async () => {
    const images = fakeImages()
    await handleGetMedia(bucketWith(), KEY, get('?w=100&format=image/webp'), images.binding)
    expect(images.outputs).toEqual([{ format: 'image/webp' }])
  })

  it('falls back to the original bytes when the binding refuses the input', async () => {
    const images = fakeImages({ fail: true })
    const response = await handleGetMedia(bucketWith(), KEY, get('?w=100'), images.binding)

    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('content-length')).toBe(String(ORIGINAL.byteLength))
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(ORIGINAL)
  })

  it('never transforms a GIF', async () => {
    const images = fakeImages()
    const response = await handleGetMedia(
      bucketWith(r2Object(new Uint8Array([7]), 'image/gif')),
      KEY,
      get('?w=100'),
      images.binding,
    )
    expect(images.transforms).toEqual([])
    expect(response.headers.get('content-type')).toBe('image/gif')
  })

  it('answers a matching variant ETag with 304', async () => {
    const response = await handleGetMedia(bucketWith(), KEY, get('?w=100', { 'if-none-match': `"${KEY}@w=100"` }))
    expect(response.status).toBe(304)
    expect(response.headers.get('etag')).toBe(`"${KEY}@w=100"`)
  })

  it('404s a key outside the upload shape before touching the bucket', async () => {
    const response = await handleGetMedia(bucketWith(), 'secrets.txt', get())
    expect(response.status).toBe(404)
  })
})
