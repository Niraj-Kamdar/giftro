import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleGetMintMetadata } from '../../../lib/api/metadata'

export const prerender = false

// `.json` is in the filename so the route serves `/api/metadata/<id>.json`.
// Marketplaces and wallets are markedly happier fetching a metadata URI that
// ends in an extension, and the asset stores this URL permanently — so it is
// worth getting right once rather than discovering it after the first mint.
export const GET: APIRoute = ({ params }) => handleGetMintMetadata(env.DB, params.id!)
