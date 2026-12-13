// Browser-side wrapper over the profile/quest API.
//
// Exists mainly so error handling happens once. The API answers validation
// failures with `{ error: { code, message, fields } }` where `fields` names the
// offending key — forms want that keyed by field, not as a flat list.

import type { FieldError } from '../validation/field'
import type { ApiErrorCode } from './http'

export type ApiFailure = {
  status: number
  code: ApiErrorCode | 'NETWORK' | 'UNKNOWN'
  message: string
  /** Field name → first reason, ready to hang off an input. */
  fields: Record<string, string>
}

export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: ApiFailure }

/** Reasons are machine constants; these are the ones a person should see. */
const REASONS: Record<string, string> = {
  REQUIRED: 'Required.',
  TOO_SHORT: 'Too short.',
  TOO_LONG: 'Too long.',
  CHARSET: 'Only letters, numbers and hyphens.',
  EDGE_HYPHEN: "Can't start or end with a hyphen.",
  RESERVED: 'That one is reserved.',
  NOT_ALLOWED: 'Not an allowed value.',
  INVALID: 'Not valid.',
  EXPECTED_ARRAY: 'Expected a list.',
  EXPECTED_OBJECT: 'Expected an object.',
  TOO_MANY_ITEMS: 'Too many.',
  TOO_MANY_PINNED: 'Too many pinned for the card.',
  CONTAINS_WHITESPACE: 'Cannot contain spaces.',
  UNSUPPORTED_SCHEME: 'Only http and https links.',
  NOT_AN_INTEGER: 'Must be a whole number.',
  OUT_OF_RANGE: 'Out of range.',
  INVALID_DATE: 'Use YYYY-MM-DD.',
  TOO_LARGE: 'Too large.',
}

export function reasonText(reason: string): string {
  return REASONS[reason] ?? reason.toLowerCase().replace(/_/g, ' ')
}

function toFieldMap(fields: FieldError[] | undefined): Record<string, string> {
  const map: Record<string, string> = {}
  for (const { field, reason } of fields ?? []) {
    // First reason wins: showing three complaints on one input is noise.
    if (!(field in map)) map[field] = reasonText(reason)
  }
  return map
}

async function send<T>(
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<ApiResult<T>> {
  let response: Response
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      // Only a caller that supersedes its own request (search, as you type)
      // needs this; everything else leaves it undefined.
      signal,
    })
  } catch {
    return {
      ok: false,
      error: {
        status: 0,
        code: 'NETWORK',
        message: 'Could not reach the server. Check your connection and try again.',
        fields: {},
      },
    }
  }

  if (response.status === 204) return { ok: true, value: undefined as T }

  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    // A body-less error still has a usable status.
  }

  if (response.ok) return { ok: true, value: payload as T }

  const error = (payload as { error?: { code?: string; message?: string; fields?: FieldError[] } })
    ?.error

  return {
    ok: false,
    error: {
      status: response.status,
      code: (error?.code as ApiErrorCode) ?? 'UNKNOWN',
      message: error?.message ?? 'Something went wrong. Try again.',
      fields: toFieldMap(error?.fields),
    },
  }
}

export const api = {
  get: <T>(path: string, options?: { signal?: AbortSignal }) =>
    send<T>('GET', path, undefined, options?.signal),
  post: <T>(path: string, body: unknown) => send<T>('POST', path, body),
  patch: <T>(path: string, body: unknown) => send<T>('PATCH', path, body),
  // DELETE can carry a body (unlike GET/HEAD), and unblocking needs to name
  // the profile it removes -- so the optional body keeps one shape for callers.
  delete: <T>(path: string, body?: unknown) => send<T>('DELETE', path, body),
}
