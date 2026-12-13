import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleGetMintQuote } from '../../../lib/api/mint'
import { findProfileByHandle } from '../../../lib/db/profile'
import { mintConfigFromEnv } from '../../../lib/mint/config'
import { readMintSettingsSafely } from '../../../lib/mint/settings'
import { normalizeHandle } from '../../../lib/validation/handle'

export const prerender = false

/**
 * `?handle=` is attribution for the funnel, not a parameter of the price: it
 * only lets a quote be counted against the sheet it was for. An unknown handle
 * is ignored rather than refused -- the quote is public and must not become a
 * handle-existence oracle.
 */
export const GET: APIRoute = async ({ url }) => {
  const requested = url.searchParams.get('handle')
  const profile = requested
    ? await findProfileByHandle(env.DB, normalizeHandle(requested))
    : null

  return handleGetMintQuote(mintConfigFromEnv(env), fetch, Date.now, {
    db: env.DB,
    profileId: profile?.id ?? null,
    settings: await readMintSettingsSafely(env.DB),
  })
}
