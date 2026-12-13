/**
 * The pure half of moderation: what a report body may contain, and which admin
 * requests the audit records.
 *
 * The database half -- the unique open-report index, blocking's effect on
 * search, a decision applying once -- lives in
 * `test/integration/moderation-api.test.ts`.
 */

import { describe, expect, it } from 'vitest'
import {
  MAX_REPORT_NOTE_LENGTH,
  REPORT_REASONS,
  parseReportCreate,
  parseReportDecision,
} from '../../src/lib/moderation/report'
import { parseBlockTarget } from '../../src/lib/moderation/block'
import { adminAuditEntry } from '../../src/lib/moderation/audit'

describe('parseReportCreate', () => {
  it.each(REPORT_REASONS)('accepts the %s reason', (reason) => {
    expect(parseReportCreate({ handle: 'niraj', reason })).toEqual({
      ok: true,
      value: { handle: 'niraj', reason, note: null, evidence: [] },
    })
  })

  it('trims the handle and keeps a note', () => {
    expect(
      parseReportCreate({ handle: '  niraj ', reason: 'SPAM', note: '  posted a scam  ' }),
    ).toEqual({
      ok: true,
      value: { handle: 'niraj', reason: 'SPAM', note: 'posted a scam', evidence: [] },
    })
  })

  it('rejects a reason outside the enum instead of storing free text', () => {
    const result = parseReportCreate({ handle: 'niraj', reason: 'I DO NOT LIKE IT' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors).toContainEqual({ field: 'reason', reason: 'NOT_ALLOWED' })
    }
  })

  it('requires both a handle and a reason', () => {
    const result = parseReportCreate({})
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors).toEqual(
        expect.arrayContaining([
          { field: 'handle', reason: 'REQUIRED' },
          { field: 'reason', reason: 'REQUIRED' },
        ]),
      )
    }
  })

  it('caps the note', () => {
    const tooLong = parseReportCreate({
      handle: 'niraj',
      reason: 'OTHER',
      note: 'x'.repeat(MAX_REPORT_NOTE_LENGTH + 1),
    })
    expect(tooLong.ok).toBe(false)
    if (!tooLong.ok) expect(tooLong.errors).toContainEqual({ field: 'note', reason: 'TOO_LONG' })

    const atCap = parseReportCreate({
      handle: 'niraj',
      reason: 'OTHER',
      note: 'x'.repeat(MAX_REPORT_NOTE_LENGTH),
    })
    expect(atCap.ok).toBe(true)
  })

  it('rejects a body that is not an object', () => {
    expect(parseReportCreate('niraj').ok).toBe(false)
  })
})

describe('parseReportDecision', () => {
  it('accepts resolve and dismiss with an optional outcome', () => {
    expect(parseReportDecision({ decision: 'RESOLVE', resolution: ' Warned. ' })).toEqual({
      ok: true,
      value: { decision: 'RESOLVE', resolution: 'Warned.', outcome: null },
    })
    expect(parseReportDecision({ decision: 'DISMISS' })).toEqual({
      ok: true,
      value: { decision: 'DISMISS', resolution: null, outcome: null },
    })
  })

  it('requires a decision from the enum', () => {
    expect(parseReportDecision({}).ok).toBe(false)
    const bad = parseReportDecision({ decision: 'DELETE THE PROFILE' })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.errors).toContainEqual({ field: 'decision', reason: 'NOT_ALLOWED' })
  })

  it('caps the resolution text', () => {
    const result = parseReportDecision({ decision: 'RESOLVE', resolution: 'x'.repeat(501) })
    expect(result.ok).toBe(false)
  })
})

describe('parseBlockTarget', () => {
  it('reads a handle', () => {
    expect(parseBlockTarget({ handle: ' niraj ' })).toEqual({
      ok: true,
      value: { handle: 'niraj' },
    })
  })

  it('requires one', () => {
    expect(parseBlockTarget({}).ok).toBe(false)
    expect(parseBlockTarget({ handle: 42 }).ok).toBe(false)
  })
})

describe('adminAuditEntry', () => {
  const write = {
    method: 'POST',
    pathname: '/api/admin/moderation/reports/abc',
    status: 200,
    actor: 'admin@giftro.fun',
  }

  it('records a successful admin write, without the body or query', () => {
    expect(adminAuditEntry(write)).toEqual({
      actor: 'admin@giftro.fun',
      action: 'POST',
      subject: '/api/admin/moderation/reports/abc',
      detail: '{"status":200}',
    })
  })

  it('records every state-changing method', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(adminAuditEntry({ ...write, method })).toMatchObject({ action: method })
    }
  })

  it('does NOT record a GET, which changes nothing', () => {
    expect(adminAuditEntry({ ...write, method: 'GET' })).toBeNull()
  })

  it('does NOT record a public write', () => {
    expect(adminAuditEntry({ ...write, pathname: '/api/report', status: 201 })).toBeNull()
    expect(adminAuditEntry({ ...write, pathname: '/api/block' })).toBeNull()
    expect(adminAuditEntry({ ...write, pathname: '/api/profile' })).toBeNull()
  })

  it('does NOT record a refused or failed admin write', () => {
    expect(adminAuditEntry({ ...write, status: 403 })).toBeNull()
    expect(adminAuditEntry({ ...write, status: 500 })).toBeNull()
  })

  it('keeps a null actor honest (a service token has no email)', () => {
    expect(adminAuditEntry({ ...write, actor: null })?.actor).toBeNull()
  })
})
