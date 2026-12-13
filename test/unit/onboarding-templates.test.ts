import { describe, expect, it } from 'vitest'
import { COMMS } from '../../src/lib/comms'
import { parseQuestCreate } from '../../src/lib/validation/quest'
import {
  PERSONAS,
  STARTER_TEMPLATES,
  templateById,
} from '../../src/lib/onboarding/templates'

describe('STARTER_TEMPLATES', () => {
  it('covers every persona exactly once', () => {
    expect(STARTER_TEMPLATES.map((template) => template.id).sort()).toEqual(
      [...PERSONAS].sort(),
    )
  })

  it('has unique labels and non-empty copy', () => {
    expect(new Set(STARTER_TEMPLATES.map((template) => template.label)).size).toBe(
      STARTER_TEMPLATES.length,
    )
    for (const template of STARTER_TEMPLATES) {
      expect(template.blurb.trim().length).toBeGreaterThan(0)
      expect(template.identity.title.trim().length).toBeGreaterThan(0)
      expect(template.identity.bio.trim().length).toBeGreaterThan(0)
    }
  })

  it('stays inside the identity field caps', () => {
    for (const template of STARTER_TEMPLATES) {
      // 48 for title, 280 for bio — the same caps IdentityForm and the API use.
      expect(template.identity.title.length).toBeLessThanOrEqual(48)
      expect(template.identity.bio.length).toBeLessThanOrEqual(280)
    }
  })

  it('only suggests comms the form actually has', () => {
    const labels = new Set(COMMS.map((comm) => comm.label))
    for (const template of STARTER_TEMPLATES) {
      for (const label of template.suggestedComms) expect(labels.has(label)).toBe(true)
    }
  })

  it('seeds a first quest the quest API would accept', () => {
    for (const template of STARTER_TEMPLATES) {
      const parsed = parseQuestCreate(template.firstQuest)
      expect(parsed.ok, `${template.id}: ${JSON.stringify(parsed)}`).toBe(true)
    }
  })

  it('looks templates up by id, and nothing up by null', () => {
    expect(templateById('developer')?.label).toBe('DEVELOPER')
    expect(templateById(null)).toBeUndefined()
  })
})
