import type { SessionConfig } from '../auth/session'
import { requireProfileOwner } from '../auth/ownership'
import { findProfileByHandle, findProfileById } from '../db/profile'
import {
  deleteQuestById,
  findQuestById,
  insertQuest,
  listQuestsByProfileId,
  updateQuestById,
} from '../db/quest'
import { normalizeHandle } from '../validation/handle'
import { parseQuestCreate, parseQuestPatch } from '../validation/quest'
import { invalidBody, json, noContent, notFound, readJsonBody, runWrite } from './http'

/**
 * Quests are addressed two ways on purpose: the collection hangs off the owning
 * profile (`/api/profile/:handle/quests`) because that is the only listing that
 * makes sense, while a single quest is addressed by id (`/api/quest/:id`) so an
 * edit does not break when the profile is renamed.
 */

export async function handleListQuests(db: D1Database, handle: string): Promise<Response> {
  const profile = await findProfileByHandle(db, normalizeHandle(handle))
  if (!profile) return notFound('profile')

  return json(await listQuestsByProfileId(db, profile.id))
}

export async function handleCreateQuest(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const profile = await findProfileByHandle(db, normalizeHandle(handle))
  if (!profile) return notFound('profile')

  const owned = await requireProfileOwner(db, profile, request, config)
  if (!owned.ok) return owned.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseQuestCreate(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const written = await runWrite(() => insertQuest(db, owned.profile.id, parsed.value))
  if (!written.ok) return written.response
  return json(written.value, 201, { location: `/api/quest/${written.value.id}` })
}

export async function handleGetQuest(db: D1Database, id: string): Promise<Response> {
  const quest = await findQuestById(db, id)
  return quest ? json(quest) : notFound('quest')
}

/** Looks up the profile a quest belongs to, for the ownership check. */
async function requireQuestOwner(
  db: D1Database,
  questId: string,
  request: Request,
  config: SessionConfig,
) {
  const quest = await findQuestById(db, questId)
  if (!quest) return { ok: false as const, response: notFound('quest') }

  // quest.profile_id is a FK with ON DELETE CASCADE, so a quest existing
  // guarantees its profile still does too.
  const profile = await findProfileById(db, quest.profileId)
  return requireProfileOwner(db, profile!, request, config)
}

export async function handlePatchQuest(
  db: D1Database,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const owned = await requireQuestOwner(db, id, request, config)
  if (!owned.ok) return owned.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseQuestPatch(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const written = await runWrite(() => updateQuestById(db, id, parsed.value))
  if (!written.ok) return written.response
  return written.value ? json(written.value) : notFound('quest')
}

export async function handleDeleteQuest(
  db: D1Database,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const owned = await requireQuestOwner(db, id, request, config)
  if (!owned.ok) return owned.response

  const written = await runWrite(() => deleteQuestById(db, id))
  if (!written.ok) return written.response
  return written.value ? noContent() : notFound('quest')
}
