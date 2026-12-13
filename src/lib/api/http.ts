import type { FieldError } from '../validation/field'

/**
 * One error shape for the whole API: `{ error: { code, message, fields? } }`.
 * `code` is what clients branch on, `message` is for humans reading logs, and
 * `fields` is only present for validation failures.
 */
export type ApiErrorCode =
  | 'INVALID_JSON'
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
  /** Minting is not configured on this deployment, or its price feed is down. */
  | 'MINT_UNAVAILABLE'
  /** The chain does not agree the claimed asset is a mint of this profile. */
  | 'MINT_UNVERIFIED'
  /** The asset named is already recorded against another profile. */
  | 'ASSET_TAKEN'
  /** Too many requests from this client in the current window. */
  | 'RATE_LIMITED'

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

export const notFound = (what: string) =>
  apiError(404, 'NOT_FOUND', `No such ${what}.`)

export const invalidBody = (fields: FieldError[]) =>
  apiError(422, 'VALIDATION_FAILED', 'One or more fields were rejected.', fields)

export const noContent = () => new Response(null, { status: 204 })

/** Distinguishes a malformed body from a body that parsed but failed validation. */
export async function readJsonBody(
  request: Request,
): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  try {
    return { ok: true, body: await request.json() }
  } catch {
    return {
      ok: false,
      response: apiError(400, 'INVALID_JSON', 'Request body must be valid JSON.'),
    }
  }
}
