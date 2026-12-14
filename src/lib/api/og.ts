/**
 * The dynamic OG/share image for a profile — generated per request rather than
 * stored, so it is always in sync with `rev` and needs no R2 write path.
 *
 * `workers-og` wraps satori (element tree → SVG) and resvg (SVG → PNG) with its
 * own vendored, pre-compiled WASM for both — raw `satori` + `@resvg/resvg-wasm`
 * pull in `harfbuzzjs`, whose Emscripten loader detects `nodejs_compat`'s
 * `process.versions.node` and takes the `require('fs')` branch, which workerd
 * has neither `require` nor a filesystem for. `workers-og` sidesteps this with
 * its own WASM-only build, and is otherwise the same satori/resvg pairing this
 * module documented — see the git history of this file for that attempt.
 *
 * Fonts are plain TTF bytes, loaded once per isolate through the Workers
 * Static Assets binding (`env.ASSETS.fetch`, passed in as `fetchAsset` so this
 * module has no import-time dependency on `cloudflare:workers`).
 */

import { ImageResponse } from 'workers-og'
import { findProfileByHandle, type Profile } from '../db/profile'
import { listBadgesByProfileId } from '../db/badge'
import { listPublicQuestsByProfileId } from '../db/quest'
import { ogCard, OG_HEIGHT, OG_WIDTH } from '../sheet/ogCard'
import { notFound } from './http'

export type FetchAsset = (url: string | URL) => Promise<Response>

/**
 * The browser may keep it five minutes, the edge an hour, and the edge may
 * keep serving the old card for a day while it fetches a new one. A card is
 * keyed by `rev`, so "old" means "one edit behind", never wrong forever.
 */
const CACHE_CONTROL = 'public, max-age=300'
const CDN_CACHE_CONTROL = 'public, max-age=3600, stale-while-revalidate=86400'

/**
 * The version stamp, same convention as the sheet and metadata routes.
 *
 * Strong rather than weak: the bytes are a pure function of the profile and
 * its quests, and a byte-range or a cache is allowed to rely on that.
 */
export function ogEtag(profile: Pick<Profile, 'handle' | 'rev'>): string {
  return `"og-${profile.handle}-${profile.rev}"`
}

/**
 * Headers the 200 and the 304 both carry.
 *
 * `Cache-Control` is spelled with that exact casing because `workers-og` merges
 * its own default header object with a plain spread: a differently-cased key
 * appends a second `Cache-Control` instead of replacing the default
 * (`public, immutable, max-age=31536000`), and the CDN would then pin the first
 * card it ever saw for a year. The CDN-specific header makes the edge policy
 * independent of that generic one.
 */
export function ogCacheHeaders(etag: string): Record<string, string> {
  return {
    ETag: etag,
    'Cache-Control': CACHE_CONTROL,
    'Cloudflare-CDN-Cache-Control': CDN_CACHE_CONTROL,
  }
}

/**
 * The conditional-request half, pure so it is testable without rendering a
 * PNG. Returns null when the tag does not match and the caller should render.
 */
export function ogNotModified(request: Request, etag: string): Response | null {
  if (request.headers.get('if-none-match') !== etag) return null
  return new Response(null, { status: 304, headers: ogCacheHeaders(etag) })
}

const FONT_FILES = [
  { name: 'Chakra Petch', weight: 400 as const, path: '/fonts/ChakraPetch-Regular.ttf' },
  { name: 'Chakra Petch', weight: 700 as const, path: '/fonts/ChakraPetch-Bold.ttf' },
  { name: 'JetBrains Mono', weight: 400 as const, path: '/fonts/JetBrainsMono-Regular.ttf' },
  { name: 'JetBrains Mono', weight: 700 as const, path: '/fonts/JetBrainsMono-Bold.ttf' },
]

type LoadedFont = { name: string; weight: 400 | 700; data: ArrayBuffer; style: 'normal' }

// Cached at module scope: an isolate handles many requests, and the font
// bytes don't change between them.
let fontsPromise: Promise<LoadedFont[]> | null = null

function loadFonts(origin: string, fetchAsset: FetchAsset): Promise<LoadedFont[]> {
  if (!fontsPromise) {
    fontsPromise = Promise.all(
      FONT_FILES.map(async (font) => ({
        name: font.name,
        weight: font.weight,
        style: 'normal' as const,
        data: await fetchAsset(new URL(font.path, origin)).then((res) => res.arrayBuffer()),
      })),
    )
  }
  return fontsPromise
}

export async function handleGetOgImage(
  db: D1Database,
  handle: string,
  request: Request,
  fetchAsset: FetchAsset,
): Promise<Response> {
  const profile = await findProfileByHandle(db, handle)
  if (!profile) return notFound('profile')

  // Same `rev`-keyed convention `[handle].astro` and `metadata.ts` use — this
  // stays consistent with the codebase's cache-invalidation approach rather
  // than inventing a new one.
  const etag = ogEtag(profile)
  const notModified = ogNotModified(request, etag)
  if (notModified) return notModified

  // Both reads happen only after the ETag short-circuit above, so a 304 costs
  // no queries. The badge summary is bounded in ogCard, not here: this passes
  // the wall and the card decides how little of it fits.
  const [quests, badges] = await Promise.all([
    listPublicQuestsByProfileId(db, profile.id),
    listBadgesByProfileId(db, profile.id),
  ])
  const origin = new URL(request.url).origin
  const fonts = await loadFonts(origin, fetchAsset)

  return new ImageResponse(ogCard(profile, quests, badges) as never, {
    width: OG_WIDTH,
    height: OG_HEIGHT,
    fonts,
    // See `ogCacheHeaders` for why the casing of `Cache-Control` matters here.
    headers: ogCacheHeaders(etag),
  })
}
