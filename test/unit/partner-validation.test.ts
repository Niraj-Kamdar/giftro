import { describe, expect, it } from 'vitest'
import {
  MAX_PARTNER_ABOUT,
  parsePartnerRequest,
} from '../../src/lib/validation/partner'

const valid = {
  name: 'Superteam TH',
  contact: 'hello@example.com',
  link: 'https://example.com',
  about: 'We run meetups and would issue attendance badges.',
}

const reasons = (result: ReturnType<typeof parsePartnerRequest>): string[] =>
  result.ok ? [] : result.errors.map((error) => `${error.field}:${error.reason}`)

describe('parsePartnerRequest', () => {
  it('accepts the full body and trims each string', () => {
    const result = parsePartnerRequest({
      ...valid,
      name: `  ${valid.name}  `,
      about: `  ${valid.about}  `,
    })

    expect(result).toEqual({
      ok: true,
      value: { ...valid, name: valid.name, about: valid.about },
    })
  })

  it('treats an absent or empty link as null', () => {
    const withoutLink: Partial<typeof valid> = { ...valid }
    delete withoutLink.link
    expect(parsePartnerRequest(withoutLink)).toMatchObject({
      ok: true,
      value: { link: null },
    })
    expect(parsePartnerRequest({ ...valid, link: '  ' })).toMatchObject({
      ok: true,
      value: { link: null },
    })
  })

  it('names every missing field', () => {
    expect(reasons(parsePartnerRequest({}))).toEqual(
      expect.arrayContaining([
        'name:REQUIRED',
        'contact:REQUIRED',
        'about:REQUIRED',
      ]),
    )
  })

  it('rejects a non-http link instead of storing it for an admin href', () => {
    expect(reasons(parsePartnerRequest({ ...valid, link: 'javascript:alert(1)' }))).toContain(
      'link:UNSUPPORTED_SCHEME',
    )
  })

  it('caps the long fields', () => {
    expect(reasons(parsePartnerRequest({ ...valid, about: 'x'.repeat(MAX_PARTNER_ABOUT + 1) }))).toContain(
      'about:TOO_LONG',
    )
  })

  it('rejects a body that is not an object', () => {
    expect(reasons(parsePartnerRequest([]))).toContain('_body:EXPECTED_OBJECT')
  })
})
