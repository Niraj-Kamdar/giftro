// Badge parsing: one string can be a handle or a wallet, a pasted CSV is
// mostly valid with a few bad lines, and a claim code is read aloud.

import { describe, expect, it } from 'vitest'
import {
  isValidClaimCode,
  parseBadgeBatchCsv,
  parseBadgeBatchRequest,
  parseBadgeIssue,
  parseBadgeRecipient,
  parseBadgeTemplateCreate,
  parseClaimCode,
  parseOrgMemberInvite,
} from '../../src/lib/validation/badge'

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

describe('parseBadgeTemplateCreate', () => {
  it('accepts a kind, a cleaned name and no description', () => {
    const result = parseBadgeTemplateCreate({ kind: 'ATTENDANCE', name: '  Devcon   2026  ' })
    expect(result).toEqual({
      ok: true,
      value: { kind: 'ATTENDANCE', name: 'Devcon 2026', description: null },
    })
  })

  it('keeps a description and clears an empty one', () => {
    expect(
      parseBadgeTemplateCreate({ kind: 'AWARD', name: 'Winner', description: 'Best in show' }),
    ).toMatchObject({ ok: true, value: { description: 'Best in show' } })
    expect(
      parseBadgeTemplateCreate({ kind: 'AWARD', name: 'Winner', description: '   ' }),
    ).toMatchObject({ ok: true, value: { description: null } })
  })

  it('rejects an unknown kind, a missing name and an over-long name', () => {
    expect(parseBadgeTemplateCreate({ kind: 'TROPHY', name: 'X' })).toEqual({
      ok: false,
      errors: [{ field: 'kind', reason: 'NOT_ALLOWED' }],
    })
    expect(parseBadgeTemplateCreate({ kind: 'AWARD' })).toEqual({
      ok: false,
      errors: [{ field: 'name', reason: 'REQUIRED' }],
    })
    expect(parseBadgeTemplateCreate({ kind: 'AWARD', name: 'x'.repeat(81) })).toEqual({
      ok: false,
      errors: [{ field: 'name', reason: 'TOO_LONG' }],
    })
  })
})

describe('parseBadgeRecipient', () => {
  it('reads a Solana address as a wallet', () => {
    expect(parseBadgeRecipient(WALLET)).toEqual({
      ok: true,
      recipient: { kind: 'WALLET', wallet: WALLET },
    })
  })

  it('normalises a handle, with or without @', () => {
    expect(parseBadgeRecipient('NIRAJ')).toEqual({
      ok: true,
      recipient: { kind: 'HANDLE', handle: 'niraj' },
    })
    expect(parseBadgeRecipient('@NIRAJ')).toEqual({
      ok: true,
      recipient: { kind: 'HANDLE', handle: 'niraj' },
    })
  })

  it('honours an explicit prefix over the shape of the value', () => {
    expect(parseBadgeRecipient(`wallet:${WALLET}`)).toEqual({
      ok: true,
      recipient: { kind: 'WALLET', wallet: WALLET },
    })
    // A 32-char base58-looking handle stays a handle when forced.
    expect(parseBadgeRecipient('handle:niraj')).toEqual({
      ok: true,
      recipient: { kind: 'HANDLE', handle: 'niraj' },
    })
  })

  it('rejects an empty value, a bad wallet and a reserved handle', () => {
    expect(parseBadgeRecipient('   ')).toEqual({ ok: false, reason: 'REQUIRED' })
    expect(parseBadgeRecipient('wallet:not-a-wallet')).toEqual({
      ok: false,
      reason: 'INVALID_WALLET',
    })
    expect(parseBadgeRecipient('admin')).toEqual({ ok: false, reason: 'RESERVED' })
  })
})

describe('parseBadgeIssue', () => {
  it('accepts a template and a recipient', () => {
    expect(parseBadgeIssue({ templateId: 't1', recipient: 'niraj', note: 'core' })).toEqual({
      ok: true,
      value: {
        templateId: 't1',
        recipient: { kind: 'HANDLE', handle: 'niraj' },
        note: 'core',
      },
    })
  })

  it('requires both the template and the recipient', () => {
    expect(parseBadgeIssue({ recipient: 'niraj' })).toEqual({
      ok: false,
      errors: [{ field: 'templateId', reason: 'REQUIRED' }],
    })
    expect(parseBadgeIssue({ templateId: 't1' })).toEqual({
      ok: false,
      errors: [{ field: 'recipient', reason: 'REQUIRED' }],
    })
  })

  it('reports a bad recipient and an over-long note', () => {
    expect(parseBadgeIssue({ templateId: 't1', recipient: 'admin' })).toEqual({
      ok: false,
      errors: [{ field: 'recipient', reason: 'RESERVED' }],
    })
    expect(
      parseBadgeIssue({ templateId: 't1', recipient: 'niraj', note: 'x'.repeat(281) }),
    ).toEqual({ ok: false, errors: [{ field: 'note', reason: 'TOO_LONG' }] })
  })
})

describe('parseBadgeBatchCsv', () => {
  it('skips a header, comments and blank lines', () => {
    const parsed = parseBadgeBatchCsv(
      ['recipient,note', '# the list', '', 'niraj,core contributor', '  '].join('\n'),
    )

    expect(parsed.errors).toEqual([])
    expect(parsed.rows).toEqual([
      { line: 4, recipient: { kind: 'HANDLE', handle: 'niraj' }, note: 'core contributor' },
    ])
  })

  it('mixes handles and wallets', () => {
    const parsed = parseBadgeBatchCsv(`@ploy,volunteer\n${WALLET}\n`)
    expect(parsed.rows.map((row) => row.recipient)).toEqual([
      { kind: 'HANDLE', handle: 'ploy' },
      { kind: 'WALLET', wallet: WALLET },
    ])
  })

  it('keeps commas in the note and strips quotes', () => {
    const parsed = parseBadgeBatchCsv('"niraj","core, contributor"')
    expect(parsed.rows[0]).toMatchObject({ note: 'core, contributor' })
  })

  it('reports bad lines by line number and keeps the good ones', () => {
    const parsed = parseBadgeBatchCsv('niraj\nnot a handle!\n')
    expect(parsed.rows).toHaveLength(1)
    expect(parsed.errors).toEqual([{ field: 'csv[2]', reason: 'CHARSET' }])
  })

  it('reports a repeated recipient once', () => {
    const parsed = parseBadgeBatchCsv('niraj\nniraj\n')
    expect(parsed.rows).toHaveLength(1)
    expect(parsed.errors).toEqual([{ field: 'csv[2]', reason: 'DUPLICATE' }])
  })

  it('caps a paste at the row limit', () => {
    const lines = Array.from({ length: 201 }, (_, index) => `user${index + 1}`)
    const parsed = parseBadgeBatchCsv(lines.join('\n'))

    expect(parsed.rows).toHaveLength(200)
    expect(parsed.errors).toEqual([{ field: 'csv', reason: 'TOO_MANY_ROWS' }])
  })
})

describe('parseBadgeBatchRequest', () => {
  it('accepts a block with some bad rows, keeping both halves', () => {
    const result = parseBadgeBatchRequest({ templateId: 't1', csv: 'niraj\nnot a handle!' })
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.value.rows).toHaveLength(1)
    expect(result.value.errors).toEqual([{ field: 'csv[2]', reason: 'CHARSET' }])
  })

  it('rejects a missing template or csv', () => {
    expect(parseBadgeBatchRequest({ csv: 'niraj' })).toEqual({
      ok: false,
      errors: [{ field: 'templateId', reason: 'REQUIRED' }],
    })
    expect(parseBadgeBatchRequest({ templateId: 't1' })).toEqual({
      ok: false,
      errors: [{ field: 'csv', reason: 'REQUIRED' }],
    })
  })

  it('rejects a block where nothing parsed', () => {
    expect(parseBadgeBatchRequest({ templateId: 't1', csv: 'not a handle!' })).toEqual({
      ok: false,
      errors: [{ field: 'csv[1]', reason: 'CHARSET' }],
    })
    expect(parseBadgeBatchRequest({ templateId: 't1', csv: '\n# nothing\n' })).toEqual({
      ok: false,
      errors: [{ field: 'csv', reason: 'EMPTY' }],
    })
  })
})

describe('claim codes', () => {
  it('accepts the generated alphabet only', () => {
    expect(isValidClaimCode('ABCD2EFGH3')).toBe(true)
    expect(isValidClaimCode('abcd2efgh3')).toBe(true)
    // O and 0 are deliberately not in the alphabet.
    expect(isValidClaimCode('ABCDOEFGH3')).toBe(false)
    expect(isValidClaimCode('SHORT')).toBe(false)
  })

  it('normalises a pasted code', () => {
    expect(parseClaimCode({ code: ' abcd2efgh3 ' })).toEqual({
      ok: true,
      value: 'ABCD2EFGH3',
    })
  })

  it('rejects a missing or malformed code', () => {
    expect(parseClaimCode({})).toEqual({
      ok: false,
      errors: [{ field: 'code', reason: 'REQUIRED' }],
    })
    expect(parseClaimCode({ code: 'ABCDOEFGH3' })).toEqual({
      ok: false,
      errors: [{ field: 'code', reason: 'INVALID' }],
    })
  })
})

describe('parseOrgMemberInvite', () => {
  it('accepts a wallet and an invitable role', () => {
    expect(parseOrgMemberInvite({ wallet: WALLET, role: 'ISSUER' })).toEqual({
      ok: true,
      value: { wallet: WALLET, role: 'ISSUER' },
    })
  })

  it('refuses OWNER and a non-address wallet', () => {
    expect(parseOrgMemberInvite({ wallet: WALLET, role: 'OWNER' })).toEqual({
      ok: false,
      errors: [{ field: 'role', reason: 'NOT_ALLOWED' }],
    })
    expect(parseOrgMemberInvite({ wallet: 'niraj', role: 'VIEWER' })).toEqual({
      ok: false,
      errors: [{ field: 'wallet', reason: 'INVALID_WALLET' }],
    })
  })
})
