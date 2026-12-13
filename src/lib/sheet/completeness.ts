/**
 * The completeness meter (F-013): what a sheet has, and the one thing worth
 * doing next.
 *
 * Derived from facts, never stored -- the same rule as XP and level. That is
 * what lets it stay honest when a field is cleared: there is no counter to
 * decrement, just the current state to read again.
 *
 * Weights sum to 100 so the percentage is the score itself rather than a
 * second calculation that can drift from the list it summarises. "Next best
 * action" is the heaviest unfinished item, with a fixed order breaking ties.
 *
 * Pure. No React, no D1.
 */

export type CompletenessInput = {
  displayName: string
  title?: string | null
  bio?: string | null
  commCount: number
  skillCount: number
  questCount: number
  hasAvatar?: boolean
  sectionCount?: number
  availability?: string | null
}

export type CompletenessCheck = {
  id: string
  label: string
  /** Where the editor should send somebody to fix it. */
  tab: string
  weight: number
  done: boolean
}

export type CompletenessAction = {
  id: string
  label: string
  tab: string
}

export type Completeness = {
  /** 0-100, the sum of the done weights. */
  percent: number
  checks: CompletenessCheck[]
  /** The single next best action, or null when everything is done. */
  next: CompletenessAction | null
}

/** Fixed priority within equal weights: the earlier entry wins. */
const CHECKS: readonly Omit<CompletenessCheck, 'done'>[] = [
  { id: 'name', label: 'Set a display name', tab: 'identity', weight: 10 },
  { id: 'bio', label: 'Write a one-line bio', tab: 'identity', weight: 20 },
  { id: 'comms', label: 'Add a way to reach you', tab: 'identity', weight: 15 },
  { id: 'quest', label: 'Post your first quest', tab: 'quests', weight: 20 },
  { id: 'skills', label: 'List a few skills', tab: 'identity', weight: 10 },
  { id: 'title', label: 'Add a role line', tab: 'identity', weight: 10 },
  { id: 'availability', label: 'Say if you are open to anything', tab: 'identity', weight: 5 },
  { id: 'avatar', label: 'Upload a portrait', tab: 'identity', weight: 5 },
  { id: 'section', label: 'Add a free-form section', tab: 'sections', weight: 5 },
]

export function deriveCompleteness(input: CompletenessInput): Completeness {
  const done: Record<string, boolean> = {
    name: input.displayName.trim().length > 0,
    bio: Boolean(input.bio?.trim()),
    comms: input.commCount > 0,
    quest: input.questCount > 0,
    skills: input.skillCount > 0,
    title: Boolean(input.title?.trim()),
    availability: Boolean(input.availability),
    avatar: input.hasAvatar === true,
    section: (input.sectionCount ?? 0) > 0,
  }

  const checks = CHECKS.map((check) => ({ ...check, done: done[check.id] ?? false }))
  const percent = checks.reduce((sum, check) => sum + (check.done ? check.weight : 0), 0)

  // Heaviest first, then the declared order -- `sort` is stable, so the array's
  // own order is the tie-break.
  const next =
    [...checks]
      .filter((check) => !check.done)
      .sort((a, b) => b.weight - a.weight)[0] ?? null

  return {
    percent,
    checks,
    next: next ? { id: next.id, label: next.label, tab: next.tab } : null,
  }
}
