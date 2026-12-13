/**
 * Reading and writing one feedback note.
 *
 * Thin on purpose: the validation is in `validation/feedback.ts` and the
 * decisions (rate limit, attribution) are in `api/feedback.ts`. This is the
 * layer that owns the SQL, so the handler stays testable without one.
 */

export type FeedbackRow = {
  id: string
  message: string
  page: string
  profile_id: string | null
  created_at: string
}

export type NewFeedback = {
  id: string
  message: string
  page: string
  profileId: string | null
  createdAt: string
}

export async function insertFeedback(db: D1Database, input: NewFeedback): Promise<{ id: string }> {
  await db
    .prepare(
      'INSERT INTO feedback (id, message, page, profile_id, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .bind(input.id, input.message, input.page, input.profileId, input.createdAt)
    .run()
  return { id: input.id }
}

/** Used by the tests and by whatever reads the inbox next. */
export async function findFeedbackById(
  db: D1Database,
  id: string,
): Promise<FeedbackRow | null> {
  return db
    .prepare('SELECT id, message, page, profile_id, created_at FROM feedback WHERE id = ?')
    .bind(id)
    .first<FeedbackRow>()
}
