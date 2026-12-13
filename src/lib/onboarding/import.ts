/**
 * `POST /api/import/github` with `{ username }` → the mapped public profile.
 *
 * Authenticated so an anonymous script cannot spend the deployment's GitHub
 * rate limit, and so the answer is only ever handed to somebody with an
 * account. The browser's body is a username and nothing else: every field in
 * the response was fetched from GitHub by this handler.
 */

import type { SessionConfig } from '../auth/session'
import { resolveAuthenticatedWallet } from '../auth/ownership'
import { apiError, json, readJsonBody } from '../api/http'
import { isRecord } from '../validation/field'
import { fetchGitHubProfile, type FetchLike } from './github'

/**
 * A 502 in the shared envelope, but with a code local to this endpoint rather
 * than one added to `ApiErrorCode` for a single upstream. The client branches
 * on the status and shows `message`; the shape is identical either way.
 */
function upstreamError(message: string): Response {
  return json({ error: { code: 'IMPORT_FAILED', message } }, 502)
}

export async function handleGitHubImport(
  request: Request,
  config: SessionConfig,
  fetchImpl: FetchLike = fetch,
): Promise<Response> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const raw = isRecord(body.body) ? body.body.username : undefined
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return apiError(422, 'VALIDATION_FAILED', 'A GitHub username is required.', [
      { field: 'username', reason: 'REQUIRED' },
    ])
  }

  const result = await fetchGitHubProfile(raw, fetchImpl)
  if (result.ok) return json(result.value)

  switch (result.error) {
    case 'INVALID_USERNAME':
      return apiError(422, 'VALIDATION_FAILED', 'That is not a GitHub username.', [
        { field: 'username', reason: 'INVALID' },
      ])
    case 'NOT_FOUND':
      return apiError(404, 'NOT_FOUND', `No GitHub user called "${raw.trim()}".`)
    case 'RATE_LIMITED': {
      const wait = result.retryAfterSeconds
      return apiError(
        429,
        'RATE_LIMITED',
        wait
          ? `GitHub is rate-limiting anonymous requests. Try again in ${Math.ceil(wait / 60)} min.`
          : 'GitHub is rate-limiting anonymous requests right now. Try again later.',
        undefined,
        { 'retry-after': String(wait ?? 60) },
      )
    }
    case 'UNAVAILABLE':
      return upstreamError('GitHub did not answer just now. Try again.')
  }
}
