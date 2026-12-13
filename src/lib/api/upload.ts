/**
 * POST /api/upload — one image, for one profile, by its owner.
 *
 * Multipart rather than JSON because the client has a `Blob` from the GIF
 * encoder and a browser's `FormData` is how a Blob becomes a request. The
 * fields are `handle`, `kind` (`banner` | `og` | `avatar`) and `file`.
 *
 * The ownership gate is the same one every other profile write goes through:
 * this endpoint stores bytes under a profile's key, so "only the owner" is
 * enforced here, not by hiding the button in the editor.
 */

import type { SessionConfig } from '../auth/session'
import { requireProfileOwner, resolveAuthenticatedWallet } from '../auth/ownership'
import { findProfileByHandle } from '../db/profile'
import { mediaKey, mediaUrl, putMedia } from '../storage/media'
import { normalizeHandle } from '../validation/handle'
import {
  MAX_UPLOAD_BYTES,
  UPLOAD_KINDS,
  validateImageUpload,
  type UploadKind,
} from '../validation/upload'
import { apiError, invalidBody, json, notFound } from './http'

/**
 * Multipart is the file plus a few short fields and boundary lines. Generous
 * enough that a legitimate 2 MB file never trips it, tight enough that the
 * whole body is bounded before it is parsed.
 */
const MULTIPART_OVERHEAD = 64 * 1024

export async function handleUpload(
  db: D1Database,
  bucket: R2Bucket,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth.response

  const declaredLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD) {
    return apiError(413, 'PAYLOAD_TOO_LARGE', `Uploads are capped at ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`)
  }

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return apiError(400, 'INVALID_BODY', 'Request body must be multipart form data.')
  }

  const handle = form.get('handle')
  if (typeof handle !== 'string' || handle.trim() === '') {
    return invalidBody([{ field: 'handle', reason: 'REQUIRED' }])
  }

  const kind = form.get('kind')
  if (typeof kind !== 'string' || !UPLOAD_KINDS.includes(kind as UploadKind)) {
    return invalidBody([{ field: 'kind', reason: 'NOT_ALLOWED' }])
  }

  const file = form.get('file')
  if (!(file instanceof File)) {
    return invalidBody([{ field: 'file', reason: 'REQUIRED' }])
  }

  // Lookups normalise but do not validate, same as every other profile route:
  // an unclaimed handle is a 404, not a 400.
  const existing = await findProfileByHandle(db, normalizeHandle(handle))
  if (!existing) return notFound('profile')

  const owned = await requireProfileOwner(db, existing, request, config)
  if (!owned.ok) return owned.response

  const bytes = new Uint8Array(await file.arrayBuffer())
  const checked = validateImageUpload({ bytes, declaredType: file.type })
  if (!checked.ok) {
    return checked.errors.some((error) => error.reason === 'TOO_LARGE')
      ? apiError(
          413,
          'PAYLOAD_TOO_LARGE',
          `Uploads are capped at ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`,
        )
      : invalidBody(checked.errors)
  }

  const key = await mediaKey({
    handle: owned.profile.handle,
    kind: kind as UploadKind,
    mime: checked.mime,
    bytes,
  })
  await putMedia(bucket, key, bytes, checked.mime)

  return json(
    {
      url: mediaUrl(key, new URL(request.url).origin),
      key,
      contentType: checked.mime,
      size: checked.size,
    },
    201,
  )
}
