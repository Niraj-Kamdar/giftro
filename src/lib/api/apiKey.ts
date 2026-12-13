/**
 * API-key management: the account surface behind `/api/v1/api-keys`.
 *
 * These are SESSION-authenticated, not bearer-authenticated: a key manages the
 * keys of the wallet that owns it, and a key must never be able to mint
 * another key. That is also why they live under `/api/v1` without requiring an
 * `Authorization` header -- the prefix versions the resource, the cookie is
 * the identity.
 *
 * The secret is returned exactly once, from POST, and no read ever includes
 * it: `ApiKeyView` has no field for the hash, let alone the key.
 */

import { resolveAuthenticatedWallet } from '../auth/ownership'
import type { SessionConfig } from '../auth/session'
import {
  API_SCOPES,
  DEFAULT_API_KEY_SCOPES,
  encodeScopes,
  generateApiKey,
  insertApiKey,
  isApiScope,
  listApiKeysByProfile,
  revokeApiKey,
  toApiKeyView,
  type ApiKeyView,
  type ApiScope,
} from '../auth/apiKey'
import { findProfileByOwnerId, isUniqueViolation, type Profile } from '../db/profile'
import { FieldReader } from '../validation/field'
import {
  apiError,
  invalidBody,
  json,
  noContent,
  notFound,
  readJsonBody,
  serverError,
} from './http'

export const API_KEY_NAME_MAX = 60

/**
 * Resolves the profile the session wallet owns. Every management handler needs
 * exactly this, and so does the webhook console -- one definition so a route
 * can never disagree about what "my profile" means.
 */
export async function requireOwnedProfile(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<{ ok: true; profile: Profile } | { ok: false; response: Response }> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth

  const profile = await findProfileByOwnerId(db, auth.wallet.walletAddress)
  if (!profile) return { ok: false, response: notFound('profile') }

  return { ok: true, profile }
}

export type ApiKeyCreateInput = { name: string; scopes: readonly ApiScope[] }

export function parseApiKeyCreate(
  body: unknown,
): { ok: true; value: ApiKeyCreateInput } | { ok: false; errors: { field: string; reason: string }[] } {
  const reader = new FieldReader(body)
  const name = reader.text('name', API_KEY_NAME_MAX)

  let scopes: ApiScope[] = [...DEFAULT_API_KEY_SCOPES]
  if (reader.has('scopes')) {
    const raw = (body as Record<string, unknown>).scopes
    if (!Array.isArray(raw)) {
      reader.errors.push({ field: 'scopes', reason: 'EXPECTED_ARRAY' })
    } else if (raw.length === 0) {
      reader.errors.push({ field: 'scopes', reason: 'REQUIRED' })
    } else {
      const seen = new Set<ApiScope>()
      for (const entry of raw) {
        if (typeof entry !== 'string' || !isApiScope(entry)) {
          reader.errors.push({ field: 'scopes', reason: 'NOT_ALLOWED' })
          continue
        }
        seen.add(entry)
      }
      scopes = API_SCOPES.filter((scope) => seen.has(scope))
    }
  }

  if (name === undefined) reader.errors.push({ field: 'name', reason: 'REQUIRED' })
  if (!reader.ok) return { ok: false, errors: reader.errors }

  return { ok: true, value: { name: name!, scopes } }
}

export async function handleListApiKeys(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const owned = await requireOwnedProfile(db, request, config)
  if (!owned.ok) return owned.response

  const keys = (await listApiKeysByProfile(db, owned.profile.id)).map(toApiKeyView)
  return json({ keys })
}

/**
 * Creates a key and returns the only copy of the secret that will ever exist.
 * The response shape is `{ key, apiKey }`: `key` is the credential, `apiKey`
 * is the row to render in the list afterwards.
 */
export async function handleCreateApiKey(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const owned = await requireOwnedProfile(db, request, config)
  if (!owned.ok) return owned.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseApiKeyCreate(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  // Prefix collision is a 72-bit event; retrying is cheaper than reasoning
  // about it. The unique index on (profile_id, name) is the real duplicate gate.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const generated = await generateApiKey()
    try {
      const record = await insertApiKey(db, {
        profileId: owned.profile.id,
        name: parsed.value.name,
        prefix: generated.prefix,
        secretHash: generated.secretHash,
        scopes: parsed.value.scopes,
      })
      return json({ key: generated.key, apiKey: toApiKeyView(record) }, 201, {
        location: `/api/v1/api-keys/${record.id}`,
      })
    } catch (error) {
      if (!isUniqueViolation(error)) {
        // Not rethrown to the middleware: its log line would carry the D1
        // message, and that names bound values (the hash, never the key).
        console.warn('[api-key] could not create key')
        return serverError()
      }
      // A name clash is the caller's mistake; a prefix clash is ours, retry.
      const { results } = await db
        .prepare('SELECT 1 FROM api_key WHERE profile_id = ? AND name = ? AND revoked_at IS NULL')
        .bind(owned.profile.id, parsed.value.name)
        .all()
      if (results.length > 0) {
        return apiError(409, 'ALREADY_EXISTS', 'A key with that name already exists.')
      }
    }
  }

  return apiError(409, 'ALREADY_EXISTS', 'Could not allocate a unique key. Try again.')
}

export async function handleRevokeApiKey(
  db: D1Database,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const owned = await requireOwnedProfile(db, request, config)
  if (!owned.ok) return owned.response

  const revoked = await revokeApiKey(db, id, owned.profile.id)
  if (!revoked) {
    // Either no such key or it was already revoked: both are "nothing left to
    // do" for a DELETE, but a key belonging to somebody else must not look
    // like a success. Existence is the discriminator, ownership already ran.
    const row = await db
      .prepare('SELECT profile_id FROM api_key WHERE id = ?')
      .bind(id)
      .first<{ profile_id: string }>()
    if (!row) return notFound('API key')
    if (row.profile_id !== owned.profile.id) {
      return apiError(403, 'FORBIDDEN', 'This API key belongs to another profile.')
    }
  }

  return noContent()
}

/** Shared with tests and the docs: the wire shape of a key, minus the secret. */
export type { ApiKeyView }

/** The scope list as the UI renders it. */
export { API_SCOPES, encodeScopes }
