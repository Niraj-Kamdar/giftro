/**
 * The persisted onboarding checklist.
 *
 * Four of the five items are *derived*, not stored: they are facts the server
 * already knows (a profile exists, it has an identity, comms and quests), so
 * asking D1 again is the only way to keep them honest across devices, and
 * storing them would be a cache with an invalidation problem. The one thing
 * nothing can know is "shared", because sharing happens on another site.
 *
 * That one bit lives in localStorage. Why not server-side:
 *
 * - It is a nudge, not data. Nothing reads it but this panel, and a lost
 *   "shared" tick costs one click.
 * - A server copy means a column, an authenticated write per tick, and a
 *   migration for a boolean that is worthless after the first week.
 * - It is not PII, so keeping it on the device is not a privacy compromise.
 *
 * The cost is real and accepted: it does not follow the person to a second
 * device or a cleared browser. If that ever matters, the fix is a column on
 * `profile` and this module is the only thing that changes.
 */

export const CHECKLIST_STORAGE_KEY = 'giftro.onboarding.checklist.v1'

export type ChecklistId = 'claim' | 'identity' | 'comms' | 'quest' | 'share'

/** What the server knows, re-read on every visit rather than persisted. */
export type ChecklistFacts = {
  /** `null` when this wallet owns nothing yet. */
  handle: string | null
  identity: boolean
  comms: boolean
  quests: number
}

export type ChecklistStored = { shared: boolean }

/** Structural, so a test can pass a Map and a browser can pass localStorage. */
export type ChecklistStorage = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export type ChecklistItem = {
  id: ChecklistId
  label: string
  hint: string
  done: boolean
  href?: string
}

const EMPTY: ChecklistStored = { shared: false }

export function readChecklist(storage: ChecklistStorage | null): ChecklistStored {
  if (!storage) return EMPTY
  try {
    const raw = storage.getItem(CHECKLIST_STORAGE_KEY)
    if (!raw) return EMPTY
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed === 'object' && parsed !== null && (parsed as { shared?: unknown }).shared === true) {
      return { shared: true }
    }
    return EMPTY
  } catch {
    // Private mode, a quota error, or somebody's old malformed value: the
    // checklist is a nudge, so the safe answer is "nothing ticked yet".
    return EMPTY
  }
}

export function writeChecklist(
  storage: ChecklistStorage | null,
  state: ChecklistStored,
): void {
  try {
    storage?.setItem(CHECKLIST_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Same reasoning as the read: never let a storage failure break the page.
  }
}

export function markShared(storage: ChecklistStorage | null): ChecklistStored {
  const next: ChecklistStored = { shared: true }
  writeChecklist(storage, next)
  return next
}

export function deriveChecklist(
  facts: ChecklistFacts,
  stored: ChecklistStored,
): ChecklistItem[] {
  const base = facts.handle ? `/${facts.handle}` : '/new'
  const edit = facts.handle ? `/${facts.handle}/edit` : null
  const identityHref = edit ? `${edit}#identity` : '/new'
  const questsHref = edit ? `${edit}#quests` : '/new'

  return [
    {
      id: 'claim',
      label: 'CLAIM A HANDLE',
      hint: 'Your address on Giftro.',
      done: facts.handle !== null,
      href: base,
    },
    {
      id: 'identity',
      label: 'ADD YOUR IDENTITY',
      hint: 'A title and a line about what you do.',
      done: facts.identity,
      href: identityHref,
    },
    {
      id: 'comms',
      label: 'ADD YOUR COMMS',
      hint: 'Where people can find you.',
      done: facts.comms,
      href: identityHref,
    },
    {
      id: 'quest',
      label: 'POST A QUEST',
      hint: 'Something you shipped, or are shipping.',
      done: facts.quests > 0,
      href: questsHref,
    },
    {
      id: 'share',
      label: 'SHARE YOUR GIFTRO',
      hint: 'Paste the link where people will see it.',
      done: stored.shared,
    },
  ]
}

export function checklistProgress(items: readonly ChecklistItem[]): {
  done: number
  total: number
} {
  return { done: items.filter((item) => item.done).length, total: items.length }
}
