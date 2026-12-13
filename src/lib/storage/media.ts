/**
 * Uploaded media in R2: where a key comes from, what a URL looks like, and the
 * two operations the Worker performs on the bucket.
 *
 * Key layout is `profiles/<handle>/<kind>-<content hash>.<ext>`, and the hash
 * is the point. A key whose name is derived from its bytes can never be
 * overwritten with different ones, so it is safe to serve it as immutable
 * forever and safe for an edge cache to keep it without ever revalidating.
 * Re-uploading identical bytes is a no-op `put` under the same key; editing the
 * banner produces a new key and the old one simply stops being linked.
 */

import { extensionFor, type UploadKind, type UploadMime } from '../validation/upload'

/** Browsers may hold these indefinitely: a key's bytes cannot change. */
export const MEDIA_CACHE_CONTROL = 'public, max-age=31536000, immutable'

/**
 * The only shape the public route will serve. Handles are normalised
 * lowercase before a key is built, and the hash is 16 bytes of SHA-256 in hex
 * (the full digest truncated deliberately: 128 bits is far past collision
 * relevance for a handful of files per profile, and half the key length).
 */
const KEY_PATTERN = /^profiles\/[a-z0-9](?:[a-z0-9-]{0,62})\/(?:banner|og|avatar|quest)-[0-9a-f]{32}\.(?:gif|png|jpg|webp)$/

export function isMediaKey(value: string): boolean {
  return KEY_PATTERN.test(value)
}

/** Hex of the first 16 bytes of the SHA-256 digest. */
export async function contentHash(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return Array.from(new Uint8Array(digest).slice(0, 16), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

export async function mediaKey(input: {
  handle: string
  kind: UploadKind
  mime: UploadMime
  bytes: ArrayBuffer | Uint8Array
}): Promise<string> {
  const hash = await contentHash(input.bytes)
  return `profiles/${input.handle}/${input.kind}-${hash}.${extensionFor(input.mime)}`
}

/**
 * Absolute, because this URL is copied into a README and into mint metadata,
 * where a relative path means nothing. The origin comes from the request that
 * uploaded it, so local dev gets localhost and production gets giftro.fun.
 */
export function mediaUrl(key: string, origin: string): string {
  return `${origin.replace(/\/+$/, '')}/media/${key}`
}

export function putMedia(
  bucket: R2Bucket,
  key: string,
  bytes: ArrayBuffer | Uint8Array,
  mime: UploadMime,
): Promise<R2Object> {
  return bucket.put(key, bytes, {
    httpMetadata: { contentType: mime, cacheControl: MEDIA_CACHE_CONTROL },
  })
}

export function getMedia(bucket: R2Bucket, key: string): Promise<R2ObjectBody | null> {
  return bucket.get(key)
}
