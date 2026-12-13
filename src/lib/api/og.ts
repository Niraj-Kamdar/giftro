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
import { findProfileByHandle } from '../db/profile'
import { listPublicQuestsByProfileId } from '../db/quest'
import { ogCard, OG_HEIGHT, OG_WIDTH } from '../sheet/ogCard'
import { notFound } from './http'

export type FetchAsset = (url: string | URL) => Promise<Response>

const CACHE_CONTROL = 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400'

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
  const etag = `"og-${profile.handle}-${profile.rev}"`
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': CACHE_CONTROL } })
  }

  const quests = await listPublicQuestsByProfileId(db, profile.id)
  const origin = new URL(request.url).origin
  const fonts = await loadFonts(origin, fetchAsset)

  return new ImageResponse(ogCard(profile, quests) as never, {
    width: OG_WIDTH,
    height: OG_HEIGHT,
    fonts,
    // `workers-og` sets its own default `Cache-Control` internally and merges
    // this object in with a plain spread rather than `Headers`, so the key has
    // to match that exact casing — a differently-cased key doesn't override it,
    // it appends a second `Cache-Control` header instead.
    headers: { ETag: etag, 'Cache-Control': CACHE_CONTROL },
  })
}
