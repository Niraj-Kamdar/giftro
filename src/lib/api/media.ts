/**
 * GET /media/<key> — the public read side of the R2 bucket.
 *
 * Served by the Worker rather than an R2 custom domain so the app keeps one
 * hostname and the same route works in local dev. Keys are content-addressed
 * (see `storage/media.ts`), which is what makes the immutable cache header
 * honest: the bytes behind a key can never change, so a browser or edge cache
 * that keeps it forever can never be wrong.
 */

import { getMedia, isMediaKey, MEDIA_CACHE_CONTROL } from '../storage/media'
import { notFound } from './http'

export async function handleGetMedia(
  bucket: R2Bucket,
  key: string,
  request: Request,
): Promise<Response> {
  // Anything outside the upload key shape is not looked up at all, so this
  // route cannot become a reader for arbitrary bucket contents.
  if (!isMediaKey(key)) return notFound('media')

  const etag = `"${key}"`
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, {
      status: 304,
      headers: { etag, 'cache-control': MEDIA_CACHE_CONTROL },
    })
  }

  const object = await getMedia(bucket, key)
  if (!object) return notFound('media')

  const headers = new Headers()
  object.writeHttpMetadata(headers)
  headers.set('etag', etag)
  headers.set('cache-control', MEDIA_CACHE_CONTROL)
  headers.set('content-length', String(object.size))
  // The type comes from what the upload validated, but the browser should
  // never second-guess it either.
  headers.set('x-content-type-options', 'nosniff')

  return new Response(object.body, { headers })
}
