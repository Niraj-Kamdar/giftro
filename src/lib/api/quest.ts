import { findProfileByHandle } from '../db/profile'
import {
  deleteQuestById,
  findQuestById,
  insertQuest,
  listQuestsByProfileId,
  updateQuestById,
} from '../db/quest'
import { normalizeHandle } from '../validation/handle'
import { parseQuestCreate, parseQuestPatch } from '../validation/quest'
import { invalidBody, json, noContent, notFound, readJsonBody } from './http'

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
): Promise<Response> {
  const profile = await findProfileByHandle(db, normalizeHandle(handle))
  if (!profile) return notFound('profile')

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseQuestCreate(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const quest = await insertQuest(db, profile.id, parsed.value)
  return json(quest, 201, { location: `/api/quest/${quest.id}` })
}

export async function handleGetQuest(db: D1Database, id: string): Promise<Response> {
  const quest = await findQuestById(db, id)
  return quest ? json(quest) : notFound('quest')
}

export async function handlePatchQuest(
  db: D1Database,
  id: string,
  request: Request,
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseQuestPatch(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const quest = await updateQuestById(db, id, parsed.value)
  return quest ? json(quest) : notFound('quest')
}

export async function handleDeleteQuest(db: D1Database, id: string): Promise<Response> {
  return (await deleteQuestById(db, id)) ? noContent() : notFound('quest')
}
