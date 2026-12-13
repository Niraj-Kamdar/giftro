import { describe, expect, it } from 'vitest'
import {
  MAX_SKILLS,
  normalizeSkill,
  normalizeSkills,
  SKILL_GROUPS,
  SKILL_TAXONOMY,
  skillSlug,
} from '../../src/lib/validation/profile'
import { findSkillBySlug } from '../../src/lib/db/skills'

describe('normalizeSkill', () => {
  it('trims, collapses whitespace and keeps the display case', () => {
    expect(normalizeSkill('  React   Native  ')).toBe('React Native')
    expect(normalizeSkill('UI/UX')).toBe('UI/UX')
    expect(normalizeSkill('Node.js')).toBe('Node.js')
  })

  it('caps length rather than rejecting a long tag', () => {
    expect(normalizeSkill('x'.repeat(80))).toHaveLength(24)
  })

  it('rejects empty and punctuation-only tags', () => {
    expect(normalizeSkill('   ')).toBeNull()
    expect(normalizeSkill('###')).toBeNull()
    expect(normalizeSkill('---')).toBeNull()
  })
})

describe('normalizeSkills', () => {
  it('dedupes case-insensitively, keeping the first spelling and order', () => {
    expect(normalizeSkills(['React', 'rust', 'react', 'RUST', 'Solana'])).toEqual([
      'React',
      'rust',
      'Solana',
    ])
  })

  it('drops invalid entries instead of losing the whole list', () => {
    expect(normalizeSkills(['', '###', 'Go'])).toEqual(['Go'])
  })

  it('stops at the cap', () => {
    const many = Array.from({ length: MAX_SKILLS + 5 }, (_, i) => `skill-${i}`)
    expect(normalizeSkills(many)).toHaveLength(MAX_SKILLS)
  })
})

describe('taxonomy', () => {
  it('is flat, non-empty and free of case-insensitive duplicates', () => {
    const lowered = SKILL_TAXONOMY.map((skill) => skill.toLowerCase())
    expect(SKILL_TAXONOMY.length).toBeGreaterThan(20)
    expect(new Set(lowered).size).toBe(lowered.length)
    expect(SKILL_GROUPS.flatMap((group) => [...group.skills])).toEqual([...SKILL_TAXONOMY])
  })

  it('slugs to URL-safe segments', () => {
    expect(skillSlug('UI/UX')).toBe('ui-ux')
    expect(skillSlug('Node.js')).toBe('node-js')
    expect(skillSlug('Solana')).toBe('solana')
    expect(skillSlug('C++')).toBe('c-plus-plus')
    expect(skillSlug('C#')).toBe('c-sharp')
    expect(skillSlug('C')).toBe('c')
  })
})

describe('findSkillBySlug', () => {
  it('prefers the curated spelling over an ad-hoc one', () => {
    expect(findSkillBySlug('react', ['react', 'REACT'])).toBe('React')
  })

  it('falls back to a stored free-form skill', () => {
    expect(findSkillBySlug('zero-knowledge', ['Zero Knowledge'])).toBe('Zero Knowledge')
  })

  it('returns null for a slug nobody has', () => {
    expect(findSkillBySlug('cobol', ['Rust'])).toBeNull()
  })
})
