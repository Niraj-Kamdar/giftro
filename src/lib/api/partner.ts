/**
 * F-112: the partner programme's two halves.
 *
 * `POST /api/partner-request` is public and anonymous -- a community should not
 * need a wallet to ask to work with us -- so it is rate-limited per client by
 * the middleware's path table (`partner:apply`) and every field is capped
 * before it reaches D1.
 *
 * `GET /api/admin/partner-requests` is the admin read, behind Cloudflare
 * Access like every other `/api/admin` route.
 */

import {
  countPartnerRequests,
  insertPartnerRequest,
  listPartnerRequests,
} from '../db/partner'
import { parsePartnerRequest } from '../validation/partner'
import { invalidBody, json, readJsonBody, runWrite } from './http'

export async function handleCreatePartnerRequest(
  db: D1Database,
  request: Request,
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parsePartnerRequest(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const write = await runWrite(() => insertPartnerRequest(db, parsed.value))
  if (!write.ok) return write.response

  return json({ id: write.value.id }, 201)
}

export async function handleListPartnerRequests(
  db: D1Database,
  url: URL,
): Promise<Response> {
  const raw = Number(url.searchParams.get('limit') ?? '200')
  const limit = Number.isFinite(raw) ? Math.min(500, Math.max(1, Math.trunc(raw))) : 200

  const [requests, total] = await Promise.all([
    listPartnerRequests(db, limit),
    countPartnerRequests(db),
  ])
  return json({ requests, total })
}
