/**
 * Asking to be listed as an org, and the answer.
 *
 * The create half is public and takes anything a person can validly describe,
 * including a handle somebody else already holds. The decide half is the admin
 * queue; nothing in this file gates it, because the gate belongs at the edge of
 * the Worker where every admin route passes through it — see `src/middleware.ts`.
 */

import type { SessionConfig } from '../auth/session'
import { resolveAuthenticatedWallet } from '../auth/ownership'
import {
  approveOrgRequest,
  findOrgRequestById,
  insertOrgRequest,
  listOrgRequests,
  rejectOrgRequest,
  type OrgRequestStatus,
} from '../db/orgRequest'
import { parseOrgRequestCreate, parseOrgRequestDecision } from '../validation/orgRequest'
import { notifyOrgRequestDecision } from '../notification/notify'
import { apiError, invalidBody, json, notFound, readJsonBody } from './http'

const STATUSES: readonly OrgRequestStatus[] = ['PENDING', 'APPROVED', 'REJECTED']

export async function handleCreateOrgRequest(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  // The requester's wallet becomes the org's admin if this is later approved,
  // so filing needs a connected wallet even though the decision itself does not.
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseOrgRequestCreate(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const created = await insertOrgRequest(db, parsed.value, auth.wallet.walletAddress)
  return json(created, 201, { location: `/api/admin/org-request/${created.id}` })
}

export async function handleListOrgRequests(db: D1Database, url: URL): Promise<Response> {
  const status = url.searchParams.get('status')
  if (status !== null && !STATUSES.includes(status as OrgRequestStatus)) {
    return invalidBody([{ field: 'status', reason: 'NOT_ALLOWED' }])
  }

  const requests = await listOrgRequests(db, (status as OrgRequestStatus | null) ?? undefined)
  return json({ requests })
}

export async function handleDecideOrgRequest(
  db: D1Database,
  id: string,
  request: Request,
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseOrgRequestDecision(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  // Looked up here so a request that never existed is a 404, while one that was
  // already decided is a 409 — two different things to tell an admin.
  const existing = await findOrgRequestById(db, id)
  if (!existing) return notFound('org request')

  const { decision, note, releaseTo } = parsed.value
  const result =
    decision === 'APPROVE'
      ? await approveOrgRequest(db, id, releaseTo, note)
      : await rejectOrgRequest(db, id, note)

  if (result.ok) {
    // A replayed approval already notified the first time; doing it again would
    // put a second copy in the org's inbox for one decision.
    if (!result.replayed) {
      await notifyOrgRequestDecision(db, { request: result.request, createdProfile: result.profile })
    }
    return json(result)
  }

  switch (result.reason) {
    case 'NOT_PENDING':
      return apiError(
        409,
        'ALREADY_DECIDED',
        `This request was already ${existing.status.toLowerCase()}.`,
      )
    case 'HANDLE_TAKEN':
      return apiError(
        409,
        'HANDLE_TAKEN',
        `giftro.fun/${existing.handle} is claimed. Say where its holder should move to, or reject the request.`,
      )
    case 'RELEASE_TAKEN':
      return apiError(409, 'RELEASE_TAKEN', `giftro.fun/${releaseTo} is taken too. Pick another.`)
    case 'OWNER_LINKED':
      return apiError(
        409,
        'FORBIDDEN',
        'The requesting wallet is linked to another profile. Unlink it before approving.',
      )
  }
}
