/**
 * POST /api/feedback, F-144.
 *
 * Public: the widget is on every page, including sheets, and nobody should have
 * to connect a wallet to say something is broken. That makes it an anonymous
 * write, so it is rate-limited per client IP (the `feedback` bucket) and every
 * field is capped before it reaches D1.
 *
 * No identity is stored. The optional profile attribution is derived here from
 * the page path -- the first segment, looked up in D1 -- rather than trusted
 * from the body, so a caller cannot pin a note on somebody else's sheet.
 */

import { findProfileByHandle } from '../db/profile'
import { insertFeedback } from '../db/feedback'
import { enforceRateLimit } from '../security/rateLimit'
import type { KvLike } from '../security/kv'
import { parseFeedbackBody, profileHandleFromPage } from '../validation/feedback'
import { invalidBody, json, readJsonBody, runWrite } from './http'

async function profileIdForPage(db: D1Database, page: string): Promise<string | null> {
  const handle = profileHandleFromPage(page)
  if (!handle) return null
  const profile = await findProfileByHandle(db, handle)
  return profile?.id ?? null
}

export async function handleCreateFeedback(
  db: D1Database,
  request: Request,
  store: KvLike,
): Promise<Response> {
  // Enforced here rather than through the middleware's path table: the route
  // is the only caller, and tests can then exercise the refusal with the real
  // handler instead of booting Astro.
  const limited = await enforceRateLimit(store, request, 'feedback')
  if (limited) return limited

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseFeedbackBody(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const profileId = await profileIdForPage(db, parsed.value.page)

  const write = await runWrite(() =>
    insertFeedback(db, {
      id: crypto.randomUUID(),
      message: parsed.value.message,
      page: parsed.value.page,
      profileId,
      createdAt: new Date().toISOString(),
    }),
  )
  if (!write.ok) return write.response

  return json({ id: write.value.id }, 201)
}
