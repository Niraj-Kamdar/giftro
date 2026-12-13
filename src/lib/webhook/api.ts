/**
 * Webhook management: the console behind `/api/v1/webhooks`.
 *
 * Like the key endpoints these are session-authenticated (the wallet owns its
 * subscriptions); the bearer API is for reading the public directory. The
 * signing secret is shown once at creation, generated if the caller did not
 * choose one, and never listed again.
 *
 * URLs are validated here rather than in the database: a subscription is a
 * standing request for the server to fetch an arbitrary address, so scheme,
 * loopback and link-local are refused before it is stored.
 */

import { requireOwnedProfile } from '../api/apiKey'
import type { SessionConfig } from '../auth/session'
import { FieldReader } from '../validation/field'
import {
  apiError,
  invalidBody,
  json,
  noContent,
  notFound,
  readJsonBody,
  serverError,
} from '../api/http'
import {
  countWebhooksByProfile,
  createWebhook,
  deleteWebhook,
  generateWebhookSecret,
  isWebhookEvent,
  listWebhooksByProfile,
  toWebhookView,
  WEBHOOK_EVENTS,
  WEBHOOK_MAX_PER_PROFILE,
  type WebhookEvent,
} from './store'

export const WEBHOOK_URL_MAX = 2048
export const WEBHOOK_SECRET_MIN = 16
export const WEBHOOK_SECRET_MAX = 128

/* ── URL policy ───────────────────────────────────────────────────────── */

const PRIVATE_IPV4 = /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/

/** Loopback, link-local and private names: never a legitimate receiver, always an SSRF. */
export function isBlockedWebhookHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host === '::1' || host === '::' || host.startsWith('::ffff:') || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true
  }
  if (host.endsWith('.local') || host.endsWith('.internal')) return true
  return PRIVATE_IPV4.test(host)
}

export type WebhookUrlCheck = { ok: true; url: string } | { ok: false; reason: string }

/**
 * `https` is required in production; http is allowed in dev and tests so a
 * local receiver works. The stored value is the normalised `URL#toString`.
 */
export function validateWebhookUrl(raw: string, requireHttps = false): WebhookUrlCheck {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { ok: false, reason: 'INVALID' }
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, reason: 'UNSUPPORTED_SCHEME' }
  }
  if (requireHttps && url.protocol !== 'https:') return { ok: false, reason: 'INSECURE' }
  if (isBlockedWebhookHost(url.hostname)) return { ok: false, reason: 'NOT_ALLOWED' }
  if (url.username || url.password) return { ok: false, reason: 'NOT_ALLOWED' }

  return { ok: true, url: url.toString() }
}

/* ── Body parsing ─────────────────────────────────────────────────────── */

export type WebhookCreateInput = {
  url: string
  events: WebhookEvent[]
  /** Absent means the server generates one. */
  secret?: string
}

export function parseWebhookCreate(
  body: unknown,
  options: { requireHttps?: boolean } = {},
): { ok: true; value: WebhookCreateInput } | { ok: false; errors: { field: string; reason: string }[] } {
  const reader = new FieldReader(body)
  const rawUrl = reader.text('url', WEBHOOK_URL_MAX)

  let url: string | undefined
  if (rawUrl !== undefined) {
    const checked = validateWebhookUrl(rawUrl, options.requireHttps ?? false)
    if (checked.ok) url = checked.url
    else reader.errors.push({ field: 'url', reason: checked.reason })
  }

  let events: WebhookEvent[] = [...WEBHOOK_EVENTS]
  if (reader.has('events')) {
    const raw = (body as Record<string, unknown>).events
    if (!Array.isArray(raw) || raw.length === 0) {
      reader.errors.push({ field: 'events', reason: Array.isArray(raw) ? 'REQUIRED' : 'EXPECTED_ARRAY' })
    } else {
      const seen = new Set<WebhookEvent>()
      for (const entry of raw) {
        if (typeof entry !== 'string' || !isWebhookEvent(entry)) {
          reader.errors.push({ field: 'events', reason: 'NOT_ALLOWED' })
          continue
        }
        seen.add(entry)
      }
      events = WEBHOOK_EVENTS.filter((event) => seen.has(event))
    }
  }

  let secret: string | undefined
  if (reader.has('secret')) {
    const raw = (body as Record<string, unknown>).secret
    if (typeof raw !== 'string') {
      reader.errors.push({ field: 'secret', reason: 'EXPECTED_STRING' })
    } else if (raw.length < WEBHOOK_SECRET_MIN) {
      reader.errors.push({ field: 'secret', reason: 'TOO_SHORT' })
    } else if (raw.length > WEBHOOK_SECRET_MAX) {
      reader.errors.push({ field: 'secret', reason: 'TOO_LONG' })
    } else {
      secret = raw
    }
  }

  if (rawUrl === undefined) reader.errors.push({ field: 'url', reason: 'REQUIRED' })
  if (!reader.ok) return { ok: false, errors: reader.errors }

  return { ok: true, value: { url: url!, events, ...(secret ? { secret } : {}) } }
}

/* ── Handlers ────────────────────────────────────────────────────────── */

export async function handleListWebhooks(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const owned = await requireOwnedProfile(db, request, config)
  if (!owned.ok) return owned.response

  const webhooks = (await listWebhooksByProfile(db, owned.profile.id)).map(toWebhookView)
  return json({ webhooks })
}

export async function handleCreateWebhook(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const owned = await requireOwnedProfile(db, request, config)
  if (!owned.ok) return owned.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseWebhookCreate(body.body, { requireHttps: import.meta.env.PROD })
  if (!parsed.ok) return invalidBody(parsed.errors)

  if ((await countWebhooksByProfile(db, owned.profile.id)) >= WEBHOOK_MAX_PER_PROFILE) {
    return invalidBody([{ field: 'webhooks', reason: 'TOO_MANY_ITEMS' }])
  }

  // Chosen by the caller or minted here; either way this response is the only
  // time it is shown.
  const secret = parsed.value.secret ?? generateWebhookSecret()
  let webhook
  try {
    webhook = await createWebhook(db, {
      profileId: owned.profile.id,
      url: parsed.value.url,
      secret,
      events: parsed.value.events,
    })
  } catch {
    // Generic on purpose: a D1 message would name the bound secret.
    console.warn('[webhook] could not create subscription')
    return serverError()
  }

  return json({ webhook: toWebhookView(webhook), secret }, 201, {
    location: `/api/v1/webhooks/${webhook.id}`,
  })
}

export async function handleDeleteWebhook(
  db: D1Database,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const owned = await requireOwnedProfile(db, request, config)
  if (!owned.ok) return owned.response

  const deleted = await deleteWebhook(db, id, owned.profile.id)
  if (!deleted) {
    const row = await db
      .prepare('SELECT profile_id FROM webhook WHERE id = ?')
      .bind(id)
      .first<{ profile_id: string }>()
    if (!row) return notFound('webhook')
    return apiError(403, 'FORBIDDEN', 'This webhook belongs to another profile.')
  }

  return noContent()
}
