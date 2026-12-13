import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleGetBadgeMintMetadata } from '../../../../lib/api/metadata'

export const prerender = false

// `.json` in the filename so the asset's permanent URI ends in an extension.
// The path is built by `badgeMetadataPath` and must match exactly: Core stores
// it at creation and cannot be asked to change it.
export const GET: APIRoute = ({ params }) => handleGetBadgeMintMetadata(env.DB, params.id!)
