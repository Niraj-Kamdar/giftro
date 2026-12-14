/**
 * F-112: what a partner application may contain.
 *
 * Pure, like every other validator: the API parses with this and the form's
 * field errors come from the same reasons. `link` is optional and only accepted
 * as an absolute http(s) URL -- it is rendered back into an admin's href, and
 * an allowlist is the only scheme check that stays right.
 */

import { FieldReader, type Validated } from './field'
import { isHttpUrl } from './url'

export const MAX_PARTNER_NAME = 80
export const MAX_PARTNER_CONTACT = 200
export const MAX_PARTNER_LINK = 300
export const MAX_PARTNER_ABOUT = 1000

export type PartnerRequestInput = {
  name: string
  contact: string
  link: string | null
  about: string
}

export function parsePartnerRequest(body: unknown): Validated<PartnerRequestInput> {
  const reader = new FieldReader(body)
  const name = reader.text('name', MAX_PARTNER_NAME)
  const contact = reader.text('contact', MAX_PARTNER_CONTACT)
  const link = reader.nullableText('link', MAX_PARTNER_LINK)
  const about = reader.text('about', MAX_PARTNER_ABOUT)

  const errors = [...reader.errors]
  if (name === undefined && !reader.has('name')) errors.push({ field: 'name', reason: 'REQUIRED' })
  if (contact === undefined && !reader.has('contact')) {
    errors.push({ field: 'contact', reason: 'REQUIRED' })
  }
  if (about === undefined && !reader.has('about')) {
    errors.push({ field: 'about', reason: 'REQUIRED' })
  }
  if (link && !isHttpUrl(link)) errors.push({ field: 'link', reason: 'UNSUPPORTED_SCHEME' })

  if (errors.length > 0 || name === undefined || contact === undefined || about === undefined) {
    return { ok: false, errors }
  }

  return { ok: true, value: { name, contact, link: link ?? null, about } }
}
