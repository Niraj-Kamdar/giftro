/**
 * oEmbed for the sheet widget (F-017).
 *
 * oEmbed is the discovery half of the embed: a consumer (Discord, a blog CMS,
 * Notion) fetches `?url=<sheet>` and gets back the iframe HTML to paste. The
 * endpoint is public and read-only, keyed by a URL, and deliberately answers
 * only for this origin's sheets -- an oEmbed provider that renders any URL is a
 * link-preview service for the whole internet, which is not what this is.
 *
 * The payload is built from the profile row, never from the request body: the
 * title and author are the sheet's own, and the only caller-controlled parts
 * are the two size hints, which are clamped.
 */

import { apiError, json, notFound } from '../api/http'
import { findProfileByHandle, type Profile } from '../db/profile'
import { normalizeHandle, validateHandle } from '../validation/handle'

export const OEMBED_VERSION = '1.0'
/** The iframe's default box: a portrait sheet, not a video. */
export const EMBED_WIDTH = 480
export const EMBED_HEIGHT = 640

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char)
}

/**
 * The handle a resource URL names, or `null`.
 *
 * Accepts both shapes a consumer might hold -- the canonical sheet
 * (`/<handle>`) and the widget itself (`/embed/<handle>`) -- and requires the
 * host to be the one serving the request. A path that is not a valid handle
 * (reserved words, bad charset) is a miss, not an error.
 */
export function parseOembedResource(resource: string, expectedHost?: string): string | null {
  let url: URL
  try {
    url = new URL(resource)
  } catch {
    return null
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (expectedHost && url.hostname.toLowerCase() !== expectedHost.toLowerCase()) return null

  const segments = url.pathname.split('/').filter(Boolean)
  const raw = segments[0] === 'embed' ? segments[1] : segments[0]
  if (!raw) return null

  const handle = normalizeHandle(raw)
  return validateHandle(handle).ok ? handle : null
}

function dimension(value: string | null, fallback: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.round(parsed)
}

/** A size hint may only make the widget smaller than its default, never bigger. */
function clamp(value: number, fallback: number): number {
  return Math.max(1, Math.min(fallback, Math.round(value)))
}

export type OembedPayload = {
  version: typeof OEMBED_VERSION
  type: 'rich'
  provider_name: 'Giftro'
  provider_url: string
  title: string
  author_name: string
  author_url: string
  html: string
  width: number
  height: number
}

export function buildOembed(
  profile: Pick<Profile, 'handle' | 'displayName'>,
  origin: string,
  maxwidth?: number,
  maxheight?: number,
): OembedPayload {
  const width = clamp(maxwidth ?? EMBED_WIDTH, EMBED_WIDTH)
  const height = clamp(maxheight ?? EMBED_HEIGHT, EMBED_HEIGHT)
  const title = `${profile.displayName} on Giftro`
  const embedUrl = `${origin}/embed/${profile.handle}`

  return {
    version: OEMBED_VERSION,
    type: 'rich',
    provider_name: 'Giftro',
    provider_url: origin,
    title,
    author_name: profile.displayName,
    author_url: `${origin}/${profile.handle}`,
    html:
      `<iframe src="${embedUrl}" width="${width}" height="${height}" ` +
      `title="${escapeHtml(title)}" loading="lazy" ` +
      `style="border:0;max-width:100%" allowfullscreen></iframe>`,
    width,
    height,
  }
}

export async function handleOembed(db: D1Database, request: Request): Promise<Response> {
  const url = new URL(request.url)
  const resource = url.searchParams.get('url')

  if (!resource) {
    return apiError(400, 'VALIDATION_FAILED', 'The url parameter is required.')
  }

  // JSON only: the spec allows a provider to decline the XML representation,
  // and nothing that consumes this asks for it.
  const format = url.searchParams.get('format')
  if (format && format !== 'json') {
    return new Response('Only format=json is supported.', { status: 501 })
  }

  const handle = parseOembedResource(resource, url.hostname)
  if (!handle) return notFound('profile')

  const profile = await findProfileByHandle(db, handle)
  if (!profile) return notFound('profile')

  const payload = buildOembed(
    profile,
    url.origin,
    dimension(url.searchParams.get('maxwidth'), EMBED_WIDTH),
    dimension(url.searchParams.get('maxheight'), EMBED_HEIGHT),
  )

  return json(payload, 200, {
    // Public, like the sheet it describes. CORS because consumers may read it
    // from the browser as well as from a server.
    'access-control-allow-origin': '*',
    'cache-control': 'public, max-age=300',
  })
}
