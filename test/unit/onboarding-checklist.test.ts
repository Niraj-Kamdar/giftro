import { describe, expect, it } from 'vitest'
import {
  CHECKLIST_STORAGE_KEY,
  checklistProgress,
  deriveChecklist,
  markShared,
  readChecklist,
  writeChecklist,
  type ChecklistFacts,
  type ChecklistStorage,
} from '../../src/lib/onboarding/checklist'

function fakeStorage(entries: Record<string, string> = {}): ChecklistStorage & {
  values: Map<string, string>
} {
  const values = new Map(Object.entries(entries))
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value)
    },
  }
}

const NOTHING: ChecklistFacts = { handle: null, identity: false, comms: false, quests: 0 }
const EVERYTHING: ChecklistFacts = {
  handle: 'niraj',
  identity: true,
  comms: true,
  quests: 2,
}

describe('deriveChecklist', () => {
  it('is five items, all open, for a brand-new visitor', () => {
    const items = deriveChecklist(NOTHING, { shared: false })
    expect(items.map((item) => item.id)).toEqual(['claim', 'identity', 'comms', 'quest', 'share'])
    expect(items.every((item) => !item.done)).toBe(true)
  })

  it('derives the four server-known items from facts', () => {
    const items = deriveChecklist(EVERYTHING, { shared: false })
    const done = Object.fromEntries(items.map((item) => [item.id, item.done]))
    expect(done).toEqual({
      claim: true,
      identity: true,
      comms: true,
      quest: true,
      share: false,
    })
  })

  it('points every undone link at the place it can be done', () => {
    const items = deriveChecklist(NOTHING, { shared: true })
    expect(items.find((item) => item.id === 'claim')?.href).toBe('/new')
    expect(items.find((item) => item.id === 'identity')?.href).toBe('/new')
    expect(items.find((item) => item.id === 'share')?.href).toBeUndefined()
  })

  it('points at the edit page once a handle exists', () => {
    const items = deriveChecklist({ ...NOTHING, handle: 'niraj' }, { shared: false })
    expect(items.find((item) => item.id === 'quest')?.href).toBe('/niraj/edit#quests')
  })
})

describe('checklist storage', () => {
  it('reads the empty state when nothing was stored', () => {
    expect(readChecklist(fakeStorage())).toEqual({ shared: false })
    expect(readChecklist(null)).toEqual({ shared: false })
  })

  it('round-trips the shared tick', () => {
    const storage = fakeStorage()
    expect(markShared(storage)).toEqual({ shared: true })
    expect(storage.values.get(CHECKLIST_STORAGE_KEY)).toBe('{"shared":true}')
    expect(readChecklist(storage)).toEqual({ shared: true })
  })

  it('ignores malformed or foreign values rather than throwing', () => {
    expect(readChecklist(fakeStorage({ [CHECKLIST_STORAGE_KEY]: '{not json' }))).toEqual({
      shared: false,
    })
    expect(readChecklist(fakeStorage({ [CHECKLIST_STORAGE_KEY]: '{"shared":"yes"}' }))).toEqual({
      shared: false,
    })
    expect(readChecklist(fakeStorage({ [CHECKLIST_STORAGE_KEY]: 'null' }))).toEqual({
      shared: false,
    })
  })

  it('survives storage that throws (private mode, quota)', () => {
    const hostile: ChecklistStorage = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    }

    expect(() => writeChecklist(hostile, { shared: true })).not.toThrow()
    expect(readChecklist(hostile)).toEqual({ shared: false })
  })
})

describe('checklistProgress', () => {
  it('counts done over total', () => {
    const items = deriveChecklist({ ...EVERYTHING, quests: 0 }, { shared: true })
    expect(checklistProgress(items)).toEqual({ done: 4, total: 5 })
  })
})
