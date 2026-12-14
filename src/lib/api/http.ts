import type { FieldError } from '../validation/field'

/**
 * One error shape for the whole API: `{ error: { code, message, fields? } }`.
 * `code` is what clients branch on, `message` is for humans reading logs, and
 * `fields` is only present for validation failures.
 */
export type ApiErrorCode =
  | 'INVALID_JSON'
  /** The body was not the shape the endpoint reads at all (e.g. not multipart). */
  | 'INVALID_BODY'
  | 'VALIDATION_FAILED'
  | 'INVALID_HANDLE'
  | 'NOT_FOUND'
  | 'HANDLE_TAKEN'
  /** The handle the incumbent was to be renamed to is itself taken. */
  | 'RELEASE_TAKEN'
  | 'ALREADY_DECIDED'
  | 'FORBIDDEN'
  /** No valid wallet identity on the request at all. */
  | 'UNAUTHORIZED'
  /** The connected wallet already owns a profile — one per wallet. */
  | 'ALREADY_HAS_PROFILE'
  /** The named row already exists (a template name, an org member). */
  | 'ALREADY_EXISTS'
  /** This template was already issued to this recipient. */
  | 'ALREADY_ISSUED'
  /** The badge is not in a state that can be claimed (already claimed, revoked, or no profile). */
  | 'NOT_CLAIMABLE'
  /** Minting is not configured on this deployment, or its price feed is down. */
  | 'MINT_UNAVAILABLE'
  /** The chain does not agree the claimed asset is a mint of this profile. */
  | 'MINT_UNVERIFIED'
  /** A claimed Solana transfer is not a confirmed payment of this quote. */
  | 'PAYMENT_UNVERIFIED'
  /** The org's plan does not cover this action, or no plan is active. */
  | 'PAYMENT_REQUIRED'
  /** The asset named is already recorded against another profile. */
  | 'ASSET_TAKEN'
  /** Too many requests from this client in the current window. */
  | 'RATE_LIMITED'
  /** The request body itself is over the size an endpoint accepts. */
  | 'PAYLOAD_TOO_LARGE'
  /** An unexpected server-side failure, e.g. a database write that D1 refused.
   *  The detail is in the logs, never in this response. */
  | 'INTERNAL'

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' }

export function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...headers },
  })
}

export function apiError(
  status: number,
  code: ApiErrorCode,
  message: string,
  fields?: FieldError[],
  headers: HeadersInit = {},
): Response {
  return json({ error: { code, message, ...(fields ? { fields } : {}) } }, status, headers)
}

export const notFound = (what: string) => apiError(404, 'NOT_FOUND', `No such ${what}.`)

export const invalidBody = (fields: FieldError[]) =>
  apiError(422, 'VALIDATION_FAILED', 'One or more fields were rejected.', fields)

/**
 * The 500 envelope. The message is fixed on purpose: a D1 error carries SQL
 * text, binding values and the driver's message, and none of that may reach a
 * client (X-081). Whoever needs the detail reads the Worker log.
 */
export const serverError = () =>
  apiError(500, 'INTERNAL', 'Something went wrong on our end. Try again.')

/**
 * Runs a database write, turning an unexpected failure into the 500 envelope
 * rather than an uncaught rejection. A batch that fails is a transaction that
 * rolled back, so the caller only has to decide what to answer.
 */
export async function runWrite<T>(
  work: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; response: Response }> {
  try {
    return { ok: true, value: await work() }
  } catch (error) {
    // The platform log, not the response: this is where the SQL and the
    // driver message survive.
    console.error(error)
    return { ok: false, response: serverError() }
  }
}

export const noContent = () => new Response(null, { status: 204 })

/**
 * The last-resort answer for an uncaught failure in an API route.
 *
 * It takes only the path, deliberately: there is no parameter through which a
 * D1 error (which names SQL), a stack trace or any other internal detail could
 * reach the body. The caller logs the actual error. `null` means the path is a
 * page, where Astro's own 500 page is the right answer.
 */
export function apiErrorResponse(pathname: string): Response | null {
  if (pathname !== '/api' && !pathname.startsWith('/api/')) return null
  return apiError(500, 'INTERNAL', 'Something went wrong on our end. Try again.')
}

/**
 * The largest request body any endpoint accepts. A profile create is the
 * biggest legitimate payload — an 8 KiB banner config plus a dozen comms and
 * the identity fields, roughly 12 KiB of JSON — so this is generous by several
 * times over. It exists because `request.json()` parses whatever an anonymous
 * caller uploads, and every per-field cap applies only *after* that parse.
 *
 * Counted in UTF-16 code units when `Content-Length` is absent (chunked
 * bodies): a multi-byte character can cost more bytes than that, but the bound
 * is on parse work, and the declared length is checked when it is there.
 */
const MAX_BODY_BYTES = 64 * 1024

/** Distinguishes a malformed body from a body that parsed but failed validation. */
export async function readJsonBody(
  request: Request,
): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return {
      ok: false,
      response: apiError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.'),
    }
  }

  try {
    const text = await request.text()
    if (text.length > MAX_BODY_BYTES) {
      return {
        ok: false,
        response: apiError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.'),
      }
    }
    return { ok: true, body: JSON.parse(text) }
  } catch {
    return {
      ok: false,
      response: apiError(400, 'INVALID_JSON', 'Request body must be valid JSON.'),
    }
  }
}
