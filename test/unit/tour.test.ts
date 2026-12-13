/**
 * F-142: the tour's one stored bit.
 *
 * Same contract as the onboarding checklist: a nudge in localStorage, read and
 * written through guarded helpers so a blocked or broken store can never break
 * the editor.
 */

import { describe, expect, it } from 'vitest'
import {
  EDITOR_TOUR_STORAGE_KEY,
  hasSeenTour,
  markTourSeen,
  resetTour,
} from '../../src/lib/tour'

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  }
}

describe('tour persistence', () => {
  it('is unseen until it is marked seen', () => {
    const storage = memoryStorage()
    expect(hasSeenTour(storage)).toBe(false)

    markTourSeen(storage)
    expect(hasSeenTour(storage)).toBe(true)
    expect(storage.data.get(EDITOR_TOUR_STORAGE_KEY)).toBe('seen')
  })

  it('can be reset, so the tour can be offered again', () => {
    const storage = memoryStorage()
    markTourSeen(storage)
    resetTour(storage)
    expect(hasSeenTour(storage)).toBe(false)
  })

  it('treats a missing or broken store as unseen rather than throwing', () => {
    expect(hasSeenTour(null)).toBe(false)
    expect(() => markTourSeen(null)).not.toThrow()

    const broken = {
      getItem: () => {
        throw new Error('storage blocked')
      },
      setItem: () => {
        throw new Error('storage blocked')
      },
    }
    expect(hasSeenTour(broken)).toBe(false)
    expect(() => markTourSeen(broken)).not.toThrow()
  })

  it('ignores somebody else’s malformed value', () => {
    const storage = memoryStorage()
    storage.setItem(EDITOR_TOUR_STORAGE_KEY, '{"seen":true}')
    expect(hasSeenTour(storage)).toBe(false)
  })
})
