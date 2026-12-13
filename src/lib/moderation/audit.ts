/**
 * Which requests the admin audit records.
 *
 * A pure decision so it can be tested without a Worker: middleware asks it
 * after the response is known, and the answer is "a write to the admin surface
 * that succeeded", nothing more.
 *
 * What is deliberately excluded, and why:
 * - **GET/HEAD/OPTIONS.** They change nothing; a log of every admin read is
 *   noise that makes the writes harder to find.
 * - **Failed writes.** A 4xx/5xx is not a privileged action that took effect,
 *   and a rejected attempt would help an attacker pad the log.
 * - **Public writes** (`/api/report`, `/api/profile`, ...). The audit is for
 *   what only an Access-holder could do.
 */

import { isAdminPath } from '../auth/adminGate'

/** Methods that can change state. A browser only sends these deliberately. */
const AUDITED_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

export type AdminAuditEntry = {
  /** Access identity email, 'dev' under the local bypass, or null (service token). */
  actor: string | null
  /** The HTTP method. */
  action: string
  /** The request pathname, never the query string. */
  subject: string | null
  /** Small JSON about the response -- the status, never the body. */
  detail: string | null
}

export type AdminAuditInput = {
  method: string
  pathname: string
  status: number
  actor: string | null
}

/**
 * The entry to write, or `null` when this request is not auditable. `status`
 * is the response the request actually produced, which is why this is called
 * after the handler rather than before it.
 */
export function adminAuditEntry({
  method,
  pathname,
  status,
  actor,
}: AdminAuditInput): AdminAuditEntry | null {
  const normalized = method.toUpperCase()

  if (!isAdminPath(pathname)) return null
  if (!AUDITED_METHODS.has(normalized)) return null
  if (status < 200 || status >= 400) return null

  return {
    actor,
    action: normalized,
    subject: pathname,
    detail: JSON.stringify({ status }),
  }
}
