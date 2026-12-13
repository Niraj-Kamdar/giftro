/**
 * The optional half of `/media`: on-the-fly variants through the Cloudflare
 * Images binding, and the URL shape the Avatar asks for.
 *
 * Everything here is a *fallback-safe* addition. Uploaded media is already
 * content-addressed and immutable, so the plain URL keeps working exactly as
 * before; a variant URL is only a different cache key over the same bytes. When
 * the binding is absent -- local dev, the test suite, a deployment that has not
 * enabled the Cloudflare image service -- the handler serves the original and
 * nothing breaks.
 */

/** The bits of the Images binding this app actually calls. */
export type ImagesBindingLike = {
  input(stream: ReadableStream<Uint8Array>): ImageTransformerLike
}

export type ImageTransformerLike = {
  transform(options: ImageTransformOptions): ImageTransformerLike
  output(options: { format: string; quality?: number }): Promise<ImageTransformationResultLike>
}

export type ImageTransformationResultLike = {
  image(options?: { encoding?: string }): ReadableStream<Uint8Array>
  contentType(): string
}

/** A subset of the binding's `ImageTransform`, the fields the query allows. */
export type ImageTransformOptions = {
  width?: number
  height?: number
  fit?: MediaFit
}

export type MediaFit = 'scale-down' | 'contain' | 'cover'

export type MediaTransform = {
  width?: number
  height?: number
  fit?: MediaFit
  format?: string
}

/** The largest variant worth generating for a portrait or a card. */
export const MAX_MEDIA_DIMENSION = 1024

/**
 * The Avatar's largest on-screen box is 176px (md:h-44), so 352 is that at 2x
 * -- the most a current display can use. Anything larger is bytes nobody sees.
 */
export const AVATAR_WIDTH = 352

const FITS: readonly MediaFit[] = ['scale-down', 'contain', 'cover']
const FORMATS = ['image/webp', 'image/avif', 'image/jpeg', 'image/png'] as const

function dimension(raw: string | null): number | undefined {
  if (!raw) return undefined
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) return undefined
  return Math.min(value, MAX_MEDIA_DIMENSION)
}

/**
 * Reads `w`, `h`, `fit` and `format` off a media URL.
 *
 * Anything unparseable is ignored rather than rejected: this is a read-only
 * public route, and a bad query should serve the original image, not a 400.
 * `null` means "no transform asked for" -- the original path, byte for byte.
 */
export function parseMediaTransform(params: URLSearchParams): MediaTransform | null {
  const width = dimension(params.get('w'))
  const height = dimension(params.get('h'))
  const rawFit = params.get('fit')
  const fit = FITS.includes(rawFit as MediaFit) ? (rawFit as MediaFit) : undefined
  const rawFormat = params.get('format')
  const format = FORMATS.includes(rawFormat as (typeof FORMATS)[number])
    ? (rawFormat as string)
    : undefined

  if (width === undefined && height === undefined && format === undefined) return null
  return { width, height, fit, format }
}

/**
 * The variant's cache identity, appended to the key in the ETag.
 *
 * Deterministic and order-independent (the fields are read by name, not from
 * the query string), so `?w=100&format=image/webp` and the same pair in the
 * other order share one cache entry.
 */
export function mediaTransformKey(transform: MediaTransform | null): string {
  if (!transform) return ''
  const parts = [
    transform.width !== undefined ? `w=${transform.width}` : '',
    transform.height !== undefined ? `h=${transform.height}` : '',
    transform.fit ? `fit=${transform.fit}` : '',
    transform.format ? `format=${transform.format.split('/')[1]}` : '',
  ].filter(Boolean)
  return parts.length > 0 ? `@${parts.join('&')}` : ''
}

/**
 * The images the binding can actually decode. GIF is deliberately absent: the
 * banner is animated, and a still variant of it would be a worse picture, not
 * a smaller one. SVG is absent because it is not a raster input.
 */
export function canTransform(contentType: string | null | undefined): boolean {
  return (
    contentType === 'image/png' ||
    contentType === 'image/jpeg' ||
    contentType === 'image/webp'
  )
}

/**
 * Adds a width to a `/media/...` URL, relative or absolute, preserving origin
 * and any existing query. Anything else -- an external avatar host, the seeded
 * glyph's absence -- is returned untouched.
 */
export function mediaVariant(url: string, width: number = AVATAR_WIDTH): string {
  const match = /^((?:https?:\/\/[^/]+)?)(\/media\/[^?#]+)(\?[^#]*)?(#.*)?$/.exec(url)
  if (!match) return url

  const [, origin, path, search = '', hash = ''] = match
  const params = new URLSearchParams(search)
  if (!params.has('w')) params.set('w', String(width))
  return `${origin}${path}?${params.toString()}${hash}`
}
