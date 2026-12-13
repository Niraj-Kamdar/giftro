/**
 * The one bit the editor tour stores: that you have seen it.
 *
 * Same reasoning as the onboarding checklist (lib/onboarding/checklist.ts):
 * this is a nudge, not data. Nothing else reads it, it is not PII, and a lost
 * tick costs one card appearing again. Server-side storage would mean a
 * column and a write per dismissal for something worthless after a week.
 *
 * The storage is injected structurally so a test can pass a Map and a browser
 * can pass localStorage; every access is guarded because storage can throw on
 * access alone (private mode, blocked cookies).
 */

export type TourStep = {
  id: string
  /** The editor tab this step is about, for the highlight. */
  tab?: string
  title: string
  body: string
}

/**
 * The editor walkthrough, in order. Kept beside the storage helpers rather
 * than in the component file so Tour.tsx exports only components (React fast
 * refresh gives up on a module that mixes the two).
 */
export const EDITOR_TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'identity',
    tab: 'identity',
    title: 'START WITH WHO YOU ARE',
    body: 'Your name, role, a line about yourself and your links. The card on the right is what those fields print to, live.',
  },
  {
    id: 'banner',
    tab: 'banner',
    title: 'MAKE THE BANNER YOURS',
    body: 'The typing intro at the top of your giftro. Same knobs the GIF generator had, rebuilt for the sheet.',
  },
  {
    id: 'quests',
    tab: 'quests',
    title: 'POST WHAT YOU BUILT',
    body: 'Projects and writing go in the quest log. Pin the few that should land first; the rest still counts.',
  },
  {
    id: 'appearance',
    tab: 'appearance',
    title: 'PICK A LOOK',
    body: 'Theme, accent, layout and type scale. The preview is the real sheet, not a mock of it.',
  },
]

export const EDITOR_TOUR_STORAGE_KEY = 'giftro.tour.editor.v1'

export type TourStorage = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

const SEEN = 'seen'

export function hasSeenTour(
  storage: TourStorage | null,
  key = EDITOR_TOUR_STORAGE_KEY,
): boolean {
  if (!storage) return false
  try {
    return storage.getItem(key) === SEEN
  } catch {
    return false
  }
}

export function markTourSeen(storage: TourStorage | null, key = EDITOR_TOUR_STORAGE_KEY): void {
  try {
    storage?.setItem(key, SEEN)
  } catch {
    // Storage full or blocked: the tour still closes for this visit.
  }
}

/** For a "show me around again" control later; nothing calls it yet. */
export function resetTour(storage: TourStorage | null, key = EDITOR_TOUR_STORAGE_KEY): void {
  try {
    storage?.removeItem?.(key)
  } catch {
    // Same as the write: never let a nudge break the page.
  }
}
