import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleGetMintQuote } from '../../../lib/api/mint'
import { mintConfigFromEnv } from '../../../lib/mint/config'

export const prerender = false

export const GET: APIRoute = () => handleGetMintQuote(mintConfigFromEnv(env))
