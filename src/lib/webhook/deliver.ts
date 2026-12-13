/**
 * Draining the webhook outbox.
 *
 * Delivery is best effort by construction, and the guarantee is worth stating
 * exactly:
 *
 *   - An event is durable the moment it is enqueued (a D1 row, written with
 *     the change that caused it). It survives a crash.
 *   - Delivery runs AFTER the response is decided: `waitUntil` in production,
 *     inline (awaited) when a caller passes no waitUntil -- which is what
 *     tests do, so assertions are deterministic.
 *   - A failed attempt is retried on a later drain, up to WEBHOOK_MAX_ATTEMPTS.
 *     There is no cron: the next request that emits an event (or the next
 *     explicit drain) is the retry tick. A quiet profile therefore retries
 *     late, and that is the documented trade rather than a hidden one.
 *   - Nothing here can fail the write that triggered it: enqueueing is
 *     try/caught by the caller, and this module never throws out of a drain.
 *
 * The fetch is injected so tests can prove the signature over the exact bytes
 * without a network, and so a future cron could reuse the same function.
 */

import {
  recordDeliveryFailure,
  recordDeliverySuccess,
  listPendingDeliveries,
  markDeliveryFailed,
  WEBHOOK_MAX_ATTEMPTS,
  type PendingDelivery,
} from './store'
import {
  DELIVERY_HEADER,
  EVENT_HEADER,
  SIGNATURE_HEADER,
  signWebhookPayload,
  signatureHeader,
} from './sign'

export type WaitUntil = (promise: Promise<unknown>) => void
export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export type WebhookDeliveryOptions = {
  /** From `locals.cfContext.waitUntil` in a route. Omitted means drain inline. */
  waitUntil?: WaitUntil
  /** Injectable for tests; defaults to the global fetch. */
  fetchImpl?: FetchLike
  now?: number
  /** Bound on how many deliveries one drain attempts. */
  limit?: number
}

/** How long one receiver may take before the attempt counts as failed. */
export const WEBHOOK_TIMEOUT_MS = 5_000

/**
 * The adapter puts the Worker's ExecutionContext on `locals.cfContext`
 * (`Astro.locals.runtime` was removed in adapter 14). Typed structurally so a
 * route can pass its locals without this module depending on Astro.
 */
export function waitUntilFrom(locals: {
  cfContext?: Pick<ExecutionContext, 'waitUntil'>
}): WaitUntil | undefined {
  return locals.cfContext
    ? locals.cfContext.waitUntil.bind(locals.cfContext)
    : undefined
}

/**
 * Schedules (or, with no waitUntil, awaits) one drain. Callers use this
 * directly after enqueueing; it is safe to call when nothing is pending.
 */
export async function drainWebhookOutbox(
  db: D1Database,
  options: WebhookDeliveryOptions = {},
): Promise<void> {
  const work = deliverPendingWebhooks(db, options)

  if (options.waitUntil) {
    // The promise owns its own errors (see below), so an unhandled rejection
    // cannot reach the platform.
    options.waitUntil(work)
    return
  }

  await work
}

/**
 * Tries every pending delivery once. Returns how many were delivered, mostly
 * for tests and logs; the caller does not need it.
 */
export async function deliverPendingWebhooks(
  db: D1Database,
  options: WebhookDeliveryOptions = {},
): Promise<number> {
  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? Date.now()
  const timestamp = Math.floor(now / 1000)

  let pending: PendingDelivery[]
  try {
    pending = await listPendingDeliveries(
      db,
      WEBHOOK_MAX_ATTEMPTS,
      options.limit ?? 20,
    )
  } catch {
    console.warn('[webhook] could not read the outbox')
    return 0
  }

  let delivered = 0
  for (const delivery of pending) {
    try {
      if (!delivery.active) {
        // The subscription was deleted or disabled after the event queued.
        // Terminal, not a retry: nothing will ever make it deliverable.
        await markDeliveryFailed(db, delivery.id, 'DISABLED')
        continue
      }

      const signature = await signWebhookPayload(delivery.secret, delivery.payload, timestamp)
      let response: Response | null = null
      try {
        response = await fetchImpl(delivery.url, {
          method: 'POST',
          // No redirects: the registration policy checked this host, and a
          // 3xx would be a second, unchecked one (the classic SSRF hop).
          redirect: 'manual',
          headers: {
            'content-type': 'application/json',
            'user-agent': 'Giftro-Webhooks/1.0',
            [EVENT_HEADER]: delivery.event,
            [DELIVERY_HEADER]: String(delivery.id),
            [SIGNATURE_HEADER]: signatureHeader(timestamp, signature),
          },
          body: delivery.payload,
          signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
        })
      } catch {
        // A fetch error message can name the URL; the log and the column get
        // a constant instead.
      }

      if (response?.ok) {
        await recordDeliverySuccess(db, delivery.id)
        delivered += 1
      } else {
        await recordDeliveryFailure(
          db,
          delivery.id,
          response ? `HTTP ${response.status}` : 'NETWORK',
          WEBHOOK_MAX_ATTEMPTS,
        )
      }
    } catch {
      // One bad row must not stop the rest of the outbox.
      console.warn('[webhook] delivery bookkeeping failed')
    }
  }

  return delivered
}
