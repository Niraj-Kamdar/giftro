/**
 * Errors.
 *
 * The Giftro API answers a failure with one envelope:
 *
 *   { "error": { "code": "VALIDATION_FAILED", "message": "…", "fields": [...] } }
 *
 * `GiftroApiError` is that envelope plus the HTTP status, so a caller can
 * branch on `code` (stable) rather than `message` (for humans) or a status that
 * several codes share. `GiftroNetworkError` is everything the envelope cannot
 * describe: the request never got an answer, or the answer was not JSON.
 */

export type ApiFieldError = {
  field: string
  reason: string
}

export type ApiErrorEnvelope = {
  error: {
    code: string
    message: string
    fields?: ApiFieldError[]
  }
}

export class GiftroError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'GiftroError'
  }
}

/** A transport failure: DNS, offline, timeout, or a body that was not JSON. */
export class GiftroNetworkError extends GiftroError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'GiftroNetworkError'
  }
}

export type GiftroApiErrorInit = {
  status: number
  code: string
  message: string
  fields?: ApiFieldError[]
  retryAfterSeconds?: number
}

export class GiftroApiError extends GiftroError {
  /** The HTTP status of the response. */
  readonly status: number
  /** The stable `error.code` from the envelope, or `HTTP_<status>` if it was not one. */
  readonly code: string
  /** Present on validation failures. */
  readonly fields?: ApiFieldError[]
  /** From `retry-after`, on a 429. */
  readonly retryAfterSeconds?: number

  constructor(init: GiftroApiErrorInit) {
    super(init.message)
    this.name = 'GiftroApiError'
    this.status = init.status
    this.code = init.code
    if (init.fields !== undefined) this.fields = init.fields
    if (init.retryAfterSeconds !== undefined) this.retryAfterSeconds = init.retryAfterSeconds
  }
}
