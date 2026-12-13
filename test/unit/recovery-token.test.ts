import { describe, expect, it } from 'vitest'
import {
  generateRecoveryToken,
  hashRecoveryToken,
  RECOVERY_TTL_MINUTES,
  recoveryEmail,
  recoveryExpiry,
} from '../../src/lib/recovery/token'

describe('recovery tokens', () => {
  it('is 32 random bytes in base64url, and never repeats', () => {
    const token = generateRecoveryToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(new Set(Array.from({ length: 50 }, generateRecoveryToken)).size).toBe(50)
  })

  it('hashes to a stable, domain-separated digest', async () => {
    const token = generateRecoveryToken()
    const hash = await hashRecoveryToken(token)

    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(await hashRecoveryToken(` ${token} `)).toBe(hash)
    expect(await hashRecoveryToken(generateRecoveryToken())).not.toBe(hash)
  })

  it('expires in fifteen minutes', () => {
    const now = Date.parse('2026-12-13T12:00:00.000Z')
    expect(Date.parse(recoveryExpiry(now)) - now).toBe(RECOVERY_TTL_MINUTES * 60 * 1000)
  })

  it('builds an email that carries the link and does not name the wallet', () => {
    const message = recoveryEmail('tok_en-1', 'niraj', 'https://giftro.fun')

    expect(message.subject).toContain('niraj')
    expect(message.body).toContain('https://giftro.fun/recover?token=tok_en-1')
    expect(message.body).toContain(`${RECOVERY_TTL_MINUTES} minutes`)
    expect(message.body.toLowerCase()).not.toContain('wallet')
  })
})
