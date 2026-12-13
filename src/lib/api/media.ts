/**
 * GET /media/<key> — the public read side of the R2 bucket.
 *
 * Served by the Worker rather than an R2 custom domain so the app keeps one
 * hostname and the same route works in local dev. Keys are content-addressed
 * (see `storage/media.ts`), which is what makes the immutable cache header
 * honest: the bytes behind a key can never change, so a browser or edge cache
 * that keeps it forever can never be wrong.
 *
 * Optional variants (`?w=`, `?h=`, `?fit=`, `?format=`) go through the
 * Cloudflare Images binding when the deployment has one. They are a different
 * URL over the same immutable bytes, so they are cached the same way; without
 * the binding the query is ignored and the original is served.
 */

import { getMedia, isMediaKey, MEDIA_CACHE_CONTROL } from '../storage/media'
import {
  canTransform,
  mediaTransformKey,
  parseMediaTransform,
  type ImagesBindingLike,
  type MediaTransform,
} from '../media/variants'
import { notFound } from './http'

function originalResponse(object: R2ObjectBody, etag: string): Response {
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

/**
 * Runs the variant through the binding. Returns null when the binding cannot
 * produce one, and the caller serves the original from the bytes it read.
 */
async function variantResponse(
  images: ImagesBindingLike,
  bytes: Uint8Array,
  contentType: string,
  transform: MediaTransform,
  etag: string,
): Promise<Response | null> {
  try {
    const output = await images
      .input(new Blob([bytes as BlobPart]).stream())
      .transform({ width: transform.width, height: transform.height, fit: transform.fit })
      // No format means "same as the source": a browser that cannot read WebP
      // must not be handed one just because a width was asked for.
      .output({ format: transform.format ?? contentType })

    const headers = new Headers()
    headers.set('content-type', output.contentType())
    headers.set('etag', etag)
    headers.set('cache-control', MEDIA_CACHE_CONTROL)
    headers.set('x-content-type-options', 'nosniff')

    return new Response(output.image(), { headers })
  } catch {
    // The binding is optional and can refuse an input (an odd colour space, a
    // format it does not decode). The original bytes are still in hand.
    return null
  }
}

export async function handleGetMedia(
  bucket: R2Bucket,
  key: string,
  request: Request,
  images?: ImagesBindingLike,
): Promise<Response> {
  // Anything outside the upload key shape is not looked up at all, so this
  // route cannot become a reader for arbitrary bucket contents.
  if (!isMediaKey(key)) return notFound('media')

  const transform = parseMediaTransform(new URL(request.url).searchParams)
  const etag = `"${key}${mediaTransformKey(transform)}"`

  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, {
      status: 304,
      headers: { etag, 'cache-control': MEDIA_CACHE_CONTROL },
    })
  }

  const object = await getMedia(bucket, key)
  if (!object) return notFound('media')

  const contentType = object.httpMetadata?.contentType ?? null
  if (transform && images && canTransform(contentType)) {
    // Buffered only on the variant path: the original is either transformed or
    // served from these same bytes, so a failed transform cannot leave a
    // half-consumed stream behind.
    const bytes = new Uint8Array(await object.arrayBuffer())
    const variant = await variantResponse(images, bytes, contentType!, transform, etag)
    if (variant) return variant

    const headers = new Headers()
    object.writeHttpMetadata(headers)
    headers.set('etag', etag)
    headers.set('cache-control', MEDIA_CACHE_CONTROL)
    headers.set('content-length', String(bytes.byteLength))
    headers.set('x-content-type-options', 'nosniff')
    return new Response(bytes as BodyInit, { headers })
  }

  return originalResponse(object, etag)
}
