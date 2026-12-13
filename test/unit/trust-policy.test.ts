/**
 * The pure trust-and-safety policy: reclaim eligibility, the generated alias,
 * impersonation outcomes, evidence links, the sanctions decision and the
 * retention cutoffs.
 *
 * These are the rules; the integration suite exercises the writes they drive.
 */

import { describe, expect, it } from 'vitest'
import {
  DORMANT_AFTER_DAYS,
  RECLAIM_COOLDOWN_DAYS,
  SQUAT_AFTER_DAYS,
  assessReclaim,
  generatedAlias,
  isGeneratedAlias,
  parseReclaimRequest,
  type ReclaimSubject,
} from '../../src/lib/moderation/reclaim'
import {
  IMPERSONATION_OUTCOMES,
  IMPERSONATION_OUTCOME_LABELS,
  IMPERSONATION_OUTCOME_STATUS,
  REPORT_REASONS,
  parseEvidenceUrl,
  parseReportCreate,
  parseReportDecision,
  parseReportEvidence,
} from '../../src/lib/moderation/report'
import { CONTENT_RULES, MINIMUM_AGE, ONBOARDING_AGE_LINE } from '../../src/lib/moderation/policy'
import {
  RETENTION_DAYS,
  retentionCutoff,
  retentionDayCutoff,
} from '../../src/lib/moderation/retention'
import {
  decideSanctions,
  isPlausibleSanctionsAddress,
  normalizeSanctionsAddress,
  parseSanctionsEntry,
} from '../../src/lib/moderation/sanctions'

const NOW = new Date('2026-12-14T00:00:00.000Z')
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString()

const subject = (overrides: Partial<ReclaimSubject> = {}): ReclaimSubject => ({
  kind: 'USER',
  verified: false,
  minted: false,
  updatedAt: daysAgo(400),
  questCount: 0,
  openImpersonationReports: 0,
  reclaimsInCooldown: 0,
  ...overrides,
})

describe('reclaim eligibility', () => {
  it('allows a dormant profile after a year, and refuses one day earlier', () => {
    expect(
      assessReclaim(subject({ updatedAt: daysAgo(DORMANT_AFTER_DAYS) }), 'DORMANT', NOW),
    ).toMatchObject({
      eligible: true,
      ageDays: DORMANT_AFTER_DAYS,
    })
    expect(
      assessReclaim(subject({ updatedAt: daysAgo(DORMANT_AFTER_DAYS - 1) }), 'DORMANT', NOW),
    ).toMatchObject({
      eligible: false,
      refusal: 'NOT_DORMANT',
    })
  })

  it('allows squatting only when inactive AND empty', () => {
    expect(
      assessReclaim(subject({ updatedAt: daysAgo(SQUAT_AFTER_DAYS) }), 'SQUATTING', NOW).eligible,
    ).toBe(true)
    // A quest is a claim to the handle, however old it is.
    expect(
      assessReclaim(subject({ updatedAt: daysAgo(300), questCount: 1 }), 'SQUATTING', NOW),
    ).toMatchObject({ eligible: false, refusal: 'NOT_SQUATTED' })
    expect(
      assessReclaim(subject({ updatedAt: daysAgo(SQUAT_AFTER_DAYS - 1) }), 'SQUATTING', NOW),
    ).toMatchObject({ eligible: false, refusal: 'NOT_SQUATTED' })
  })

  it('needs an open impersonation report for impersonation, and allows a minted one', () => {
    expect(
      assessReclaim(subject({ openImpersonationReports: 2, minted: true }), 'IMPERSONATION', NOW)
        .eligible,
    ).toBe(true)
    expect(assessReclaim(subject(), 'IMPERSONATION', NOW)).toMatchObject({
      eligible: false,
      refusal: 'NO_IMPERSONATION_REPORT',
    })
  })

  it('never touches an org, a verified profile, or one already reclaimed recently', () => {
    expect(assessReclaim(subject({ kind: 'ORG' }), 'DORMANT', NOW)).toMatchObject({
      refusal: 'ORG_PROFILE',
    })
    expect(assessReclaim(subject({ verified: true }), 'DORMANT', NOW)).toMatchObject({
      refusal: 'VERIFIED_PROFILE',
    })
    expect(assessReclaim(subject({ reclaimsInCooldown: 1 }), 'DORMANT', NOW)).toMatchObject({
      refusal: 'RECENTLY_RECLAIMED',
    })
    // The cooldown is the rate limit, whatever the reason.
    expect(
      assessReclaim(
        subject({ reclaimsInCooldown: 1, openImpersonationReports: 1 }),
        'IMPERSONATION',
        NOW,
      ),
    ).toMatchObject({ refusal: 'RECENTLY_RECLAIMED' })
    expect(RECLAIM_COOLDOWN_DAYS).toBe(30)
  })

  it('refuses a minted profile for dormant or squatting, but not for impersonation', () => {
    const minted = subject({ minted: true })
    expect(assessReclaim(minted, 'DORMANT', NOW)).toMatchObject({ refusal: 'MINTED_PROFILE' })
    expect(assessReclaim(minted, 'SQUATTING', NOW)).toMatchObject({ refusal: 'MINTED_PROFILE' })
  })

  it('refuses an unreadable timestamp rather than guessing', () => {
    expect(assessReclaim(subject({ updatedAt: 'not a date' }), 'DORMANT', NOW)).toMatchObject({
      refusal: 'BAD_TIMESTAMP',
    })
  })

  it('explains every refusal in one sentence', () => {
    for (const refusal of [
      'ORG_PROFILE',
      'VERIFIED_PROFILE',
      'MINTED_PROFILE',
      'RECENTLY_RECLAIMED',
      'NOT_DORMANT',
      'NOT_SQUATTED',
      'NO_IMPERSONATION_REPORT',
      'BAD_TIMESTAMP',
    ] as const) {
      const result = assessReclaim(
        subject({
          kind: refusal === 'ORG_PROFILE' ? 'ORG' : 'USER',
          verified: refusal === 'VERIFIED_PROFILE',
          minted: refusal === 'MINTED_PROFILE',
          reclaimsInCooldown: refusal === 'RECENTLY_RECLAIMED' ? 1 : 0,
          updatedAt:
            refusal === 'BAD_TIMESTAMP'
              ? 'nope'
              : refusal === 'NOT_DORMANT'
                ? daysAgo(1)
                : daysAgo(400),
          questCount: refusal === 'NOT_SQUATTED' ? 3 : 0,
        }),
        refusal === 'NOT_SQUATTED'
          ? 'SQUATTING'
          : refusal === 'NO_IMPERSONATION_REPORT'
            ? 'IMPERSONATION'
            : 'DORMANT',
        NOW,
      )
      expect(result.eligible).toBe(false)
      if (!result.eligible) {
        expect(result.refusal).toBe(refusal)
        expect(result.message.length).toBeGreaterThan(20)
      }
    }
  })
})

describe('generated alias', () => {
  it('fits the handle limit and stays a valid handle for a maximum-length input', () => {
    const alias = generatedAlias('a'.repeat(32), 'AB12cd34')
    expect(alias.length).toBeLessThanOrEqual(32)
    expect(alias).toMatch(/^[a-z0-9-]+$/)
    expect(alias.endsWith('-rab12cd34')).toBe(true)
  })

  it('trims a trailing hyphen left by truncation and sanitises the suffix', () => {
    // 23 chars then a hyphen, so the slice at the boundary ends with one.
    const handle = `${'a'.repeat(23)}-b`
    const alias = generatedAlias(handle, 'zz-!!')
    expect(alias).not.toMatch(/--/)
    expect(alias.endsWith('-rzz')).toBe(true)
  })

  it('keeps short handles intact and recognises its own output', () => {
    const alias = generatedAlias('abcd', 'deadbeef')
    expect(alias).toBe('abcd-rdeadbeef')
    expect(isGeneratedAlias(alias)).toBe(true)
    expect(isGeneratedAlias('abcd')).toBe(false)
  })

  it('parses the admin request body', () => {
    const parsed = parseReclaimRequest({ handle: 'Squat', reason: 'DORMANT', note: ' old ' })
    expect(parsed).toEqual({
      ok: true,
      value: { handle: 'Squat', reason: 'DORMANT', note: 'old' },
    })
    expect(parseReclaimRequest({ handle: 'x', reason: 'BECAUSE' }).ok).toBe(false)
    expect(parseReclaimRequest({ reason: 'DORMANT' }).ok).toBe(false)
  })
})

describe('impersonation outcomes', () => {
  it('has a label and a terminal status for every outcome', () => {
    for (const outcome of IMPERSONATION_OUTCOMES) {
      expect(IMPERSONATION_OUTCOME_LABELS[outcome]).toBeTruthy()
      expect(['RESOLVED', 'DISMISSED']).toContain(IMPERSONATION_OUTCOME_STATUS[outcome])
    }
    expect(IMPERSONATION_OUTCOME_STATUS.DISMISS).toBe('DISMISSED')
    expect(IMPERSONATION_OUTCOME_STATUS.RENAME).toBe('RESOLVED')
  })

  it('parses an optional outcome on a decision', () => {
    const withOutcome = parseReportDecision({ decision: 'RESOLVE', outcome: 'VERIFY_REAL' })
    expect(withOutcome.ok && withOutcome.value.outcome).toBe('VERIFY_REAL')

    const without = parseReportDecision({ decision: 'DISMISS' })
    expect(without.ok && without.value.outcome).toBeNull()

    expect(parseReportDecision({ decision: 'RESOLVE', outcome: 'BAN' }).ok).toBe(false)
  })
})

describe('evidence links', () => {
  it('accepts absolute http(s) URLs only', () => {
    expect(parseEvidenceUrl('https://x.com/a/status/1')).toBe('https://x.com/a/status/1')
    expect(parseEvidenceUrl('http://example.com/evidence')).toBe('http://example.com/evidence')
    // The one that would be an XSS if it were stored and rendered as a link.
    expect(parseEvidenceUrl('javascript:alert(1)')).toBeNull()
    expect(parseEvidenceUrl('ftp://example.com/file')).toBeNull()
    expect(parseEvidenceUrl('/relative/path')).toBeNull()
    expect(parseEvidenceUrl(`https://example.com/${'a'.repeat(400)}`)).toBeNull()
  })

  it('carries evidence through the public report body and caps the list', () => {
    const parsed = parseReportCreate({
      handle: 'bob',
      reason: 'IMPERSONATION',
      evidence: ['https://x.com/real/status/1', 'https://example.com/proof'],
    })
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.value.evidence).toEqual([
        'https://x.com/real/status/1',
        'https://example.com/proof',
      ])
    }

    const bad = parseReportCreate({
      handle: 'bob',
      reason: 'SPAM',
      evidence: ['javascript:alert(1)'],
    })
    expect(bad.ok).toBe(false)

    const tooMany = parseReportCreate({
      handle: 'bob',
      reason: 'SPAM',
      evidence: Array.from({ length: 6 }, (_, index) => `https://example.com/${index}`),
    })
    expect(tooMany.ok).toBe(false)
  })

  it('parses the admin append body', () => {
    expect(parseReportEvidence({ url: 'https://example.com/x' })).toEqual({
      ok: true,
      value: { url: 'https://example.com/x' },
    })
    expect(parseReportEvidence({ url: 'not a url' }).ok).toBe(false)
    expect(parseReportEvidence({}).ok).toBe(false)
  })
})

describe('sanctions decision', () => {
  it('allows a clean address, denies a listed one, and fails closed on an error', () => {
    expect(decideSanctions({ matched: false })).toEqual({ allowed: true })
    expect(decideSanctions({ matched: true, source: 'OFAC SDN' })).toEqual({
      allowed: false,
      reason: 'LISTED',
      source: 'OFAC SDN',
    })
    // The whole policy in one assertion: an unreadable list is a refusal.
    expect(decideSanctions({ error: true })).toEqual({
      allowed: false,
      reason: 'UNAVAILABLE',
      source: null,
    })
  })

  it('preserves base58 case and trims only whitespace', () => {
    const address = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
    expect(normalizeSanctionsAddress(`  ${address} `)).toBe(address)
    expect(isPlausibleSanctionsAddress(address)).toBe(true)
    expect(isPlausibleSanctionsAddress('short')).toBe(false)
    expect(isPlausibleSanctionsAddress('has space')).toBe(false)
  })

  it('parses an admin entry and rejects an implausible address', () => {
    const parsed = parseSanctionsEntry({
      address: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
      source: 'OFAC SDN',
    })
    expect(parsed.ok).toBe(true)
    expect(parseSanctionsEntry({ address: 'nope', source: 'MANUAL' }).ok).toBe(false)
    expect(
      parseSanctionsEntry({ address: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM' }).ok,
    ).toBe(false)
  })
})

describe('retention policy', () => {
  it('derives every cutoff from the one table', () => {
    expect(retentionCutoff('adminAudit', NOW)).toBe(daysAgo(RETENTION_DAYS.adminAudit))
    expect(retentionCutoff('sanctionsScreen', NOW)).toBe(daysAgo(RETENTION_DAYS.sanctionsScreen))
    // The analytics cutoff is a day string, matching profile_analytics.day.
    expect(retentionDayCutoff(NOW)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(retentionDayCutoff(NOW) < NOW.toISOString().slice(0, 10)).toBe(true)
  })

  it('keeps sanctions and reclaim records longer than the operational logs', () => {
    expect(RETENTION_DAYS.sanctionsScreen).toBeGreaterThan(RETENTION_DAYS.notificationOutbox)
    expect(RETENTION_DAYS.handleReclaim).toBeGreaterThan(RETENTION_DAYS.analytics)
  })
})

describe('age policy and content rules', () => {
  it('is a 13+ policy, stated in the UI string', () => {
    expect(MINIMUM_AGE).toBe(13)
    expect(ONBOARDING_AGE_LINE).toContain('13')
  })

  it('maps every content rule to a real report reason', () => {
    for (const rule of CONTENT_RULES) {
      expect(REPORT_REASONS).toContain(rule.reportAs)
    }
  })
})
