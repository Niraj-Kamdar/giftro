/**
 * F-112: partner applications, stored as typed and read by an admin.
 *
 * No identity is attached: the row is the application, not a profile. That is
 * why there is no foreign key here -- deleting a profile must not delete or
 * orphan somebody's application.
 */

import type { PartnerRequestInput } from '../validation/partner'

export type PartnerRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED'

export type PartnerRequest = PartnerRequestInput & {
  id: string
  status: PartnerRequestStatus
  createdAt: string
}

type PartnerRow = {
  id: string
  name: string
  contact: string
  link: string | null
  about: string
  status: PartnerRequestStatus
  created_at: string
}

const toPartnerRequest = (row: PartnerRow): PartnerRequest => ({
  id: row.id,
  name: row.name,
  contact: row.contact,
  link: row.link,
  about: row.about,
  status: row.status,
  createdAt: row.created_at,
})

export async function insertPartnerRequest(
  db: D1Database,
  input: PartnerRequestInput,
  now = new Date().toISOString(),
): Promise<PartnerRequest> {
  const row = await db
    .prepare(
      `INSERT INTO partner_request (id, name, contact, link, about, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       RETURNING *`,
    )
    .bind(crypto.randomUUID(), input.name, input.contact, input.link, input.about, now)
    .first<PartnerRow>()

  return toPartnerRequest(row!)
}

export async function listPartnerRequests(
  db: D1Database,
  limit = 200,
): Promise<PartnerRequest[]> {
  const { results } = await db
    .prepare('SELECT * FROM partner_request ORDER BY created_at DESC LIMIT ?')
    .bind(Math.min(500, Math.max(1, limit)))
    .all<PartnerRow>()

  return results.map(toPartnerRequest)
}

export async function countPartnerRequests(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM partner_request').first<{ n: number }>()
  return row?.n ?? 0
}
