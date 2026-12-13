/**
 * What an upload accepts, and how it decides.
 *
 * A browser's `File.type` is a claim, not a fact: it comes from the filename
 * extension on most systems, and a non-browser client can send anything at
 * all. So the bytes decide the type (their magic numbers) and the declared
 * type is only cross-checked against that. A mismatch is rejected rather than
 * trusted either way — storing PNG bytes under `image/gif` would make the
 * served file lie to every consumer of it.
 *
 * Pure on purpose: no `File`, no `FormData`, no bindings. The handler reads the
 * request; this decides whether what it read is an image.
 */

import type { FieldError } from './field'

/** A README banner is the target, and a 2 MB GIF is already a large one. */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024

export const UPLOAD_MIME_TYPES = [
  'image/gif',
  'image/png',
  'image/jpeg',
  'image/webp',
] as const

export type UploadMime = (typeof UPLOAD_MIME_TYPES)[number]

/** What the key ends in. `jpeg` is a MIME subtype, `jpg` is the extension. */
const EXTENSIONS: Record<UploadMime, string> = {
  'image/gif': 'gif',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}

export function extensionFor(mime: UploadMime): string {
  return EXTENSIONS[mime]
}

/**
 * What an uploaded file is for. `og` is reserved for a pre-rendered share card,
 * `avatar` for the portrait on the sheet, `quest` for a quest's media card
 * (F-008) -- all three are stored the same way, the kind is only the key's
 * prefix and what the caller does with the URL.
 */
export const UPLOAD_KINDS = ['banner', 'og', 'avatar', 'quest'] as const
export type UploadKind = (typeof UPLOAD_KINDS)[number]

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false
  return signature.every((byte, index) => bytes[index] === byte)
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
/** `GIF87a` and `GIF89a` share the first four bytes. */
const GIF_SIGNATURE = [0x47, 0x49, 0x46, 0x38]
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff]
const RIFF_SIGNATURE = [0x52, 0x49, 0x46, 0x46]
/** The four bytes after RIFF's length field. */
const WEBP_SIGNATURE = [0x57, 0x45, 0x42, 0x50]

/**
 * The image type the bytes actually are, or `null`. Only the four formats the
 * app can render are recognised; anything else is not an upload error worth
 * naming more precisely.
 */
export function sniffImageMime(bytes: Uint8Array): UploadMime | null {
  if (startsWith(bytes, PNG_SIGNATURE)) return 'image/png'
  if (startsWith(bytes, GIF_SIGNATURE)) return 'image/gif'
  if (startsWith(bytes, JPEG_SIGNATURE)) return 'image/jpeg'
  if (startsWith(bytes, RIFF_SIGNATURE) && startsWith(bytes.subarray(8), WEBP_SIGNATURE)) {
    return 'image/webp'
  }
  return null
}

export type UploadCheck =
  | { ok: true; mime: UploadMime; extension: string; size: number }
  | { ok: false; errors: FieldError[] }

/**
 * Size first, then what the bytes are, then whether the client's claim agrees.
 * `declaredType` may be empty (a client that did not say); it is never
 * allowed to override the bytes.
 */
export function validateImageUpload(input: {
  bytes: Uint8Array
  declaredType: string
}): UploadCheck {
  const size = input.bytes.byteLength

  if (size === 0) return { ok: false, errors: [{ field: 'file', reason: 'EMPTY' }] }
  if (size > MAX_UPLOAD_BYTES) {
    return { ok: false, errors: [{ field: 'file', reason: 'TOO_LARGE' }] }
  }

  const mime = sniffImageMime(input.bytes)
  if (!mime) return { ok: false, errors: [{ field: 'file', reason: 'UNSUPPORTED_TYPE' }] }

  const declared = input.declaredType.trim().toLowerCase()
  if (declared && declared !== mime) {
    return { ok: false, errors: [{ field: 'file', reason: 'TYPE_MISMATCH' }] }
  }

  return { ok: true, mime, extension: extensionFor(mime), size }
}
