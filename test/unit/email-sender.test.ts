// F-146: the sender seam. What matters is the decision -- no provider means no
// sender -- and that each adapter passes exactly what the outbox stored.

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  consoleEmailSender,
  maskEmail,
  selectEmailSender,
  type EmailMessage,
} from '../../src/lib/notification/sender'
import {
  BASE_RETRY_DELAY_MS,
  MAX_DELIVERY_ATTEMPTS,
  MAX_RETRY_DELAY_MS,
  retryDelayMs,
} from '../../src/lib/notification/drain'

afterEach(() => {
  vi.unstubAllGlobals()
})

const MESSAGE: EmailMessage = {
  to: 'gm@you.dev',
  subject: 'Badge issued',
  text: 'Open https://giftro.fun/recover?token=super-secret',
}

describe('sender selection', () => {
  it('is null when nothing is configured', () => {
    expect(selectEmailSender({})).toBeNull()
    expect(selectEmailSender({ provider: '' })).toBeNull()
    expect(selectEmailSender({ provider: 'smtp' })).toBeNull()
  })

  it('is null when the chosen provider is missing its binding or key', () => {
    expect(selectEmailSender({ provider: 'cloudflare', from: 'hi@giftro.fun' })).toBeNull()
    expect(selectEmailSender({ provider: 'resend', from: 'hi@giftro.fun' })).toBeNull()
    // A binding with no from address is not a sender either.
    expect(
      selectEmailSender({ provider: 'cloudflare', binding: { send: async () => undefined } }),
    ).toBeNull()
  })

  it('only allows the console sender in development', () => {
    expect(selectEmailSender({ provider: 'console' })).toBeNull()
    expect(selectEmailSender({ provider: 'console', dev: false })).toBeNull()
    expect(selectEmailSender({ provider: 'console', dev: true })?.name).toBe('console')
  })
})

describe('cloudflare adapter', () => {
  it('hands the binding the structured message it expects', async () => {
    const calls: unknown[] = []
    const sender = selectEmailSender({
      provider: 'cloudflare',
      from: 'Giftro <hi@giftro.fun>',
      binding: { send: async (message) => void calls.push(message) },
    })

    await sender!.send(MESSAGE)

    expect(calls).toEqual([
      { from: 'Giftro <hi@giftro.fun>', to: 'gm@you.dev', subject: 'Badge issued', text: MESSAGE.text },
    ])
  })
})

describe('https adapter', () => {
  it('posts the message and the key, and never puts the key in the body', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const sender = selectEmailSender({ provider: 'resend', from: 'hi@giftro.fun', apiKey: 'k-123' })
    await sender!.send(MESSAGE)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.resend.com/emails')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer k-123')
    expect(JSON.parse(String(init.body))).toEqual({
      from: 'hi@giftro.fun',
      to: ['gm@you.dev'],
      subject: 'Badge issued',
      text: MESSAGE.text,
    })
    expect(String(init.body)).not.toContain('k-123')
  })

  it('throws on a non-2xx with the status only, not the response body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('gm@you.dev is not allowed', { status: 422 })),
    )

    const sender = selectEmailSender({ provider: 'resend', from: 'hi@giftro.fun', apiKey: 'k' })
    await expect(sender!.send(MESSAGE)).rejects.toThrow('email provider answered 422')
    await expect(sender!.send(MESSAGE)).rejects.not.toThrow(/gm@you/)
  })
})

describe('console sender', () => {
  it('logs metadata only: no body, no token, no full address', async () => {
    const lines: string[] = []
    const sender = consoleEmailSender({ info: (line: string) => lines.push(line) })

    await sender.send(MESSAGE)

    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('Badge issued')
    expect(lines[0]).toContain('g***@you.dev')
    expect(lines[0]).not.toContain('super-secret')
    expect(lines[0]).not.toContain('https://giftro.fun/recover')
  })
})

describe('maskEmail', () => {
  it('keeps the domain and the first character only', () => {
    expect(maskEmail('gm@you.dev')).toBe('g***@you.dev')
    expect(maskEmail('not-an-address')).toBe('***')
    expect(maskEmail('a@')).toBe('***')
  })
})

describe('retry backoff', () => {
  it('doubles from a minute and caps at an hour', () => {
    expect(retryDelayMs(1)).toBe(BASE_RETRY_DELAY_MS)
    expect(retryDelayMs(2)).toBe(BASE_RETRY_DELAY_MS * 2)
    expect(retryDelayMs(3)).toBe(BASE_RETRY_DELAY_MS * 4)
    expect(retryDelayMs(50)).toBe(MAX_RETRY_DELAY_MS)
  })

  it('stops after a small, fixed number of attempts', () => {
    expect(MAX_DELIVERY_ATTEMPTS).toBe(5)
  })
})
