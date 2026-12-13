/**
 * The client.
 *
 * One class, one private `request` method, and a method per documented v1
 * operation. It knows nothing about Giftro's server: no D1, no wallet, no
 * Worker types -- just `fetch`, the bearer header, and the wire shapes.
 */

import {
  GiftroApiError,
  GiftroError,
  GiftroNetworkError,
  type ApiErrorEnvelope,
} from './errors'
import type {
  BadgeOnSheet,
  OrgDetail,
  OrgListParams,
  Profile,
  ProfileList,
  ProfileListParams,
  PublicBadge,
  SearchParams,
  SearchResponse,
} from './types'

/** Production. Override `baseUrl` to point at a sandbox or a local dev server. */
export const GIFTRO_API_URL = 'https://giftro.fun'

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export type GiftroClientOptions = {
  /** `gft_<prefix>_<secret>`, created at `/settings` or `POST /api/v1/api-keys`. */
  apiKey: string
  /** Origin of the API. Defaults to {@link GIFTRO_API_URL}. */
  baseUrl?: string
  /** Injectable for tests or a non-global fetch. */
  fetch?: FetchLike
  /** Client-side timeout in milliseconds. Omitted means no timeout. */
  timeoutMs?: number
}

type QueryValue = string | number | boolean | undefined
type Query = Record<string, QueryValue>

const trimTrailingSlashes = (value: string) => value.replace(/\/+$/, '')

/**
 * The envelope is the only error shape v1 promises, but a proxy or a crash can
 * still return HTML, so this is best effort and the status is the fallback.
 */
async function readErrorEnvelope(response: Response): Promise<ApiErrorEnvelope | null> {
  try {
    const body: unknown = await response.json()
    if (!body || typeof body !== 'object' || !('error' in body)) return null
    const error = (body as { error: unknown }).error
    if (!error || typeof error !== 'object') return null
    const { code, message, fields } = error as Record<string, unknown>
    if (typeof code !== 'string' || typeof message !== 'string') return null
    return {
      error: {
        code,
        message,
        ...(Array.isArray(fields)
          ? { fields: fields as NonNullable<ApiErrorEnvelope['error']['fields']> }
          : {}),
      },
    }
  } catch {
    return null
  }
}

export class GiftroClient {
  private readonly apiKey: string
  private readonly baseUrl: string
  private readonly fetchImpl: FetchLike
  private readonly timeoutMs: number | undefined

  constructor(options: GiftroClientOptions) {
    if (!options.apiKey || options.apiKey.trim() === '') {
      throw new GiftroError('An API key is required.')
    }
    this.apiKey = options.apiKey
    this.baseUrl = trimTrailingSlashes(options.baseUrl ?? GIFTRO_API_URL)
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init))
    this.timeoutMs = options.timeoutMs
  }

  /* ── Profiles ──────────────────────────────────────────────────────── */

  /** `GET /api/v1/profiles` [profiles:read] -- newest first, 0-based pages. */
  listProfiles(params: ProfileListParams = {}): Promise<ProfileList> {
    return this.request('/api/v1/profiles', { ...params })
  }

  /** `GET /api/v1/profiles/{handle}` [profiles:read] */
  getProfile(handle: string): Promise<Profile> {
    return this.request(`/api/v1/profiles/${encodeURIComponent(handle)}`)
  }

  /** `GET /api/v1/profiles/{handle}/badges` [badges:read] -- claimed, no claim codes. */
  listProfileBadges(handle: string): Promise<{ badges: BadgeOnSheet[] }> {
    return this.request(`/api/v1/profiles/${encodeURIComponent(handle)}/badges`)
  }

  /* ── Badges ────────────────────────────────────────────────────────── */

  /** `GET /api/v1/badges/{id}` [badges:read] */
  getBadge(id: string): Promise<PublicBadge> {
    return this.request(`/api/v1/badges/${encodeURIComponent(id)}`)
  }

  /* ── Orgs ──────────────────────────────────────────────────────────── */

  /** `GET /api/v1/orgs` [orgs:read] -- the profile list with `kind=ORG`. */
  listOrgs(params: OrgListParams = {}): Promise<ProfileList> {
    return this.request('/api/v1/orgs', { ...params })
  }

  /** `GET /api/v1/orgs/{handle}` [orgs:read] -- 404 unless it is an ORG. */
  getOrg(handle: string): Promise<OrgDetail> {
    return this.request(`/api/v1/orgs/${encodeURIComponent(handle)}`)
  }

  /* ── Search ────────────────────────────────────────────────────────── */

  /** `GET /api/v1/search` [search:read] -- 1-based pages, like `/api/search`. */
  search(params: SearchParams = {}): Promise<SearchResponse> {
    return this.request('/api/v1/search', { ...params })
  }

  /* ── Transport ─────────────────────────────────────────────────────── */

  private async request<T>(path: string, query: Query = {}): Promise<T> {
    const url = new URL(`${this.baseUrl}${path}`)
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value))
    }

    const headers = new Headers({
      accept: 'application/json',
      authorization: `Bearer ${this.apiKey}`,
    })
    const init: RequestInit = { method: 'GET', headers }
    if (this.timeoutMs !== undefined) init.signal = AbortSignal.timeout(this.timeoutMs)

    let response: Response
    try {
      response = await this.fetchImpl(url, init)
    } catch (cause) {
      throw new GiftroNetworkError('Could not reach the Giftro API.', { cause })
    }

    if (!response.ok) {
      const envelope = await readErrorEnvelope(response)
      const retryAfter = Number(response.headers.get('retry-after'))
      throw new GiftroApiError({
        status: response.status,
        code: envelope?.error.code ?? `HTTP_${response.status}`,
        message: envelope?.error.message ?? `The Giftro API answered ${response.status}.`,
        ...(envelope?.error.fields ? { fields: envelope.error.fields } : {}),
        ...(Number.isFinite(retryAfter) && retryAfter > 0 ? { retryAfterSeconds: retryAfter } : {}),
      })
    }

    if (response.status === 204) return undefined as T

    try {
      return (await response.json()) as T
    } catch (cause) {
      throw new GiftroNetworkError('The Giftro API returned an invalid JSON body.', { cause })
    }
  }
}
