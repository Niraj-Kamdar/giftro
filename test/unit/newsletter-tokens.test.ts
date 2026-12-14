// F-049 / F-110: the pure half of the newsletter -- tokens, the confirmation
// message and the per-recipient footer.

import { describe, expect, it } from 'vitest'
import {
  confirmExpiry,
  confirmationEmail,
  generateNewsletterToken,
  hashNewsletterToken,
  issueEmailBody,
  NEWSLETTER_CONFIRM_TTL_HOURS,
  unsubscribeLink,
} from '../../src/lib/notification/newsletter'

describe('newsletter tokens', () => {
  it('is 32 random bytes in base64url and never repeats', () => {
    const token = generateNewsletterToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(new Set(Array.from({ length: 50 }, generateNewsletterToken)).size).toBe(50)
  })

  it('hashes to a stable, domain-separated digest', async () => {
    const token = generateNewsletterToken()
    const hash = await hashNewsletterToken(token)

    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(await hashNewsletterToken(` ${token} `)).toBe(hash)
    expect(await hashNewsletterToken(generateNewsletterToken())).not.toBe(hash)
  })

  it('expires the confirmation in the documented window', () => {
    const now = Date.parse('2026-12-14T12:00:00.000Z')
    expect(Date.parse(confirmExpiry(now)) - now).toBe(
      NEWSLETTER_CONFIRM_TTL_HOURS * 60 * 60 * 1000,
    )
  })
})

describe('newsletter copy', () => {
  it('puts the confirmation link in the mail and no address', () => {
    const message = confirmationEmail('tok_en-1', 'https://giftro.fun')

    expect(message.body).toContain('https://giftro.fun/digest/newsletter?confirm=tok_en-1')
    expect(message.body).toContain(`${NEWSLETTER_CONFIRM_TTL_HOURS} hours`)
    expect(message.body).not.toContain('@')
  })

  it('appends each recipient’s own unsubscribe link to an issue', () => {
    const link = unsubscribeLink('https://giftro.fun', 'unsub-tok')
    const body = issueEmailBody('This week on Giftro.', link)

    expect(body).toContain('This week on Giftro.')
    expect(body).toContain('Unsubscribe: https://giftro.fun/digest/newsletter?unsubscribe=unsub-tok')
  })

  it('keeps an unsubscribe token URL-safe even if it is not', () => {
    expect(unsubscribeLink('https://giftro.fun', 'a/b+c')).toContain('a%2Fb%2Bc')
  })
})
