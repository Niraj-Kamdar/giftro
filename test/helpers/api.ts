/** Request builders and assertions shared by the API integration suites. */

const ORIGIN = 'https://giftro.dev'

export const jsonRequest = (method: string, body: unknown, headers: HeadersInit = {}): Request =>
  new Request(`${ORIGIN}/api`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

export const post = (body: unknown, headers?: HeadersInit) => jsonRequest('POST', body, headers)
export const patch = (body: unknown, headers?: HeadersInit) => jsonRequest('PATCH', body, headers)

/** DELETE carries no body, only (maybe) an identity token. */
export const del = (headers: HeadersInit = {}) => new Request(`${ORIGIN}/api`, { method: 'DELETE', headers })

/** Reads a JSON response, failing loudly with the body when the status is wrong. */
export async function expectStatus<T>(response: Response, status: number): Promise<T> {
  const payload = response.status === 204 ? undefined : await response.json()
  if (response.status !== status) {
    throw new Error(
      `expected ${status}, got ${response.status}: ${JSON.stringify(payload)}`,
    )
  }
  return payload as T
}

export type ApiErrorBody = {
  error: { code: string; message: string; fields?: { field: string; reason: string }[] }
}

/**
 * Migrations run once per file, so each test truncates rather than re-migrates.
 * `profile_fts` is cleared explicitly rather than relying only on the delete
 * trigger: it is external-content, so a stale index would fail silently
 * instead of raising a foreign-key-style error.
 */
export const truncate = (db: D1Database) =>
  db.batch([
    db.prepare('DELETE FROM quest'),
    db.prepare('DELETE FROM org_request'),
    db.prepare('DELETE FROM profile'),
    db.prepare('DELETE FROM profile_fts'),
  ])
