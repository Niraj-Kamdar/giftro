/**
 * The one seam between the outbox and whatever actually delivers mail (F-146).
 *
 * Nothing in this app sends an email itself. A queue row is written by
 * `notify.ts` or the recovery/newsletter handlers, and a SENDER drains it. This
 * module is the only place that knows how to turn a queued message into a real
 * one, and it fails closed: no provider configured means no sender, and a
 * sender that is `null` is refused by the drain rather than silently defaulting
 * to something that mails people.
 *
 * Two adapters, deliberately different transports:
 *
 * - `cloudflare` uses the `send_email` binding from Email Routing. It is a
 *   Worker binding, so it is selected only when the deployment declared one in
 *   `wrangler.jsonc` -- `env.EMAIL` here.
 * - `resend` is plain HTTPS with an API key. Any provider with the same
 *   request shape can stand in by pointing `endpoint` at it.
 *
 * The console sender is for local development and tests only: it logs metadata
 * and delivers nothing. It is never selected in a production build.
 *
 * What is never logged, anywhere here: the message body (recovery links and
 * unsubscribe tokens live in it) and the full recipient address.
 */

export type EmailMessage = {
  to: string
  subject: string
  /** Plain text. The only format the outbox stores. */
  text: string
}

export interface EmailSender {
  /** Short label for the admin queue and logs. Never a key, never an address. */
  readonly name: string
  send(message: EmailMessage): Promise<void>
}

/**
 * The subset of Cloudflare's `SendEmail` binding this app calls. Structural
 * rather than the generated global type, because the binding is optional and
 * absent from `wrangler.jsonc` until an operator adds it.
 */
export type EmailBindingLike = {
  send(message: {
    from: string
    to: string
    subject: string
    text: string
  }): Promise<unknown>
}

export type EmailSenderConfig = {
  /** `cloudflare`, `resend` or `console`. Unset/unknown means no sender. */
  provider?: string | null
  /** Envelope sender, e.g. `Giftro <hello@giftro.fun>`. Required by real providers. */
  from?: string | null
  /** `env.EMAIL`, when wrangler declares a `send_email` binding. */
  binding?: EmailBindingLike | null
  /** The HTTPS provider's key, a secret. */
  apiKey?: string | null
  /** Overridable for tests; the provider's real endpoint otherwise. */
  endpoint?: string | null
  /** `import.meta.env.DEV`. The console sender exists only here. */
  dev?: boolean
  /** Injected in tests so log assertions do not touch the real console. */
  log?: Pick<Console, 'info'>
}

export const RESEND_ENDPOINT = 'https://api.resend.com/emails'

/**
 * `gm@you.dev` -> `g***@you.dev`. Enough for an operator to see which inbox a
 * message went to and not enough to harvest it from a log.
 */
export function maskEmail(address: string): string {
  const at = address.lastIndexOf('@')
  if (at <= 0 || at === address.length - 1) return '***'
  return `${address[0]}***@${address.slice(at + 1)}`
}

/**
 * A sender that logs and delivers nothing. Metadata only: the subject is a
 * notification title, and the body is where tokens live, so it is not printed.
 */
export function consoleEmailSender(log: Pick<Console, 'info'> = console): EmailSender {
  return {
    name: 'console',
    async send(message) {
      log.info(
        `[mail:console] "${message.subject}" -> ${maskEmail(message.to)} (not delivered; no provider bound, body not logged)`,
      )
    },
  }
}

/** Cloudflare Email Routing's `send_email` binding. */
export function cloudflareEmailSender(from: string, binding: EmailBindingLike): EmailSender {
  return {
    name: 'cloudflare',
    async send(message) {
      await binding.send({
        from,
        to: message.to,
        subject: message.subject,
        text: message.text,
      })
    },
  }
}

/** HTTPS provider (Resend's shape). Errors carry the status, never the body. */
export function httpsEmailSender(
  from: string,
  apiKey: string,
  endpoint = RESEND_ENDPOINT,
): EmailSender {
  return {
    name: 'resend',
    async send(message) {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
        }),
      })

      if (!response.ok) {
        // The response body can echo the recipient; the status cannot.
        throw new Error(`email provider answered ${response.status}`)
      }
    },
  }
}

/**
 * The whole provider decision, in one pure function.
 *
 * Returns `null` unless the selected provider has everything it needs. That is
 * the feature: an operator who sets `EMAIL_PROVIDER` but forgets the binding or
 * the key gets NO sender (and a drain that refuses to run), not a half-working
 * one that quietly drops mail.
 */
export function selectEmailSender(config: EmailSenderConfig): EmailSender | null {
  const provider = (config.provider ?? '').trim().toLowerCase()
  if (!provider) return null

  if (provider === 'console') {
    return config.dev ? consoleEmailSender(config.log ?? console) : null
  }

  const from = (config.from ?? '').trim()
  if (!from) return null

  if (provider === 'cloudflare') {
    return config.binding ? cloudflareEmailSender(from, config.binding) : null
  }

  if (provider === 'resend' || provider === 'https') {
    const key = (config.apiKey ?? '').trim()
    return key ? httpsEmailSender(from, key, config.endpoint ?? RESEND_ENDPOINT) : null
  }

  return null
}

/**
 * What a Worker route hands in: the same decision, read off `env`. Declared here
 * rather than in `env.d.ts` so the optional binding does not have to appear in
 * the generated Worker types -- it only exists when an operator adds it to
 * `wrangler.jsonc`.
 */
export type MailEnvironment = {
  EMAIL_PROVIDER?: string
  EMAIL_FROM?: string
  EMAIL?: EmailBindingLike
  RESEND_API_KEY?: string
}

export function selectEmailSenderFromEnv(
  env: MailEnvironment,
  dev: boolean,
  log?: Pick<Console, 'info'>,
): EmailSender | null {
  return selectEmailSender({
    provider: env.EMAIL_PROVIDER,
    from: env.EMAIL_FROM,
    binding: env.EMAIL,
    apiKey: env.RESEND_API_KEY,
    dev,
    log,
  })
}
