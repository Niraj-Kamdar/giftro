/**
 * Every admin endpoint, one by one, against the gate.
 *
 * The gate lives in middleware, so calling an admin handler directly would
 * bypass exactly the thing being tested and prove nothing. Instead this
 * enumerates the admin routes that actually exist on disk and asserts each is
 * refused without a verified Access token (403), refused when the deployment
 * is unconfigured, and allowed with one. A new admin route is picked up
 * automatically.
 *
 * There is deliberately no 401 branch: Access is edge-level, so an
 * unauthenticated request never reaches the Worker with a challengeable
 * identity — the gate answers 403 for both "no token" and "bad token".
 */

import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { adminGate } from '../../src/lib/auth/adminGate'
import type { AccessConfig, AccessIdentity } from '../../src/lib/auth/access'

const PAGES = join(import.meta.dirname, '../../src/pages')
const ADMIN_API_DIR = join(PAGES, 'api/admin')

const CONFIG: AccessConfig = { teamDomain: 'giftro.cloudflareaccess.com', aud: 'admin-aud' }
const IDENTITY: AccessIdentity = { email: 'admin@giftro.fun', subject: 'admin-1' }

/** `/api/admin/org-request/[id].ts` → `/api/admin/org-request/sample-id`. */
function routePaths(dir: string): string[] {
  const paths: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      paths.push(...routePaths(full))
      continue
    }
    if (!entry.name.endsWith('.ts')) continue

    const route = relative(PAGES, full)
      .replace(/\.ts$/, '')
      .replace(/\[[^\]]+\]/g, 'sample')
    paths.push(`/${route}`)
  }
  return paths
}

const ENDPOINTS = [...routePaths(ADMIN_API_DIR), '/admin']

const request = (pathname: string, headers: HeadersInit = {}) =>
  new Request(`https://giftro.fun${pathname}`, { headers })

const run = (
  pathname: string,
  options: {
    headers?: HeadersInit
    config?: AccessConfig
    verify?: () => Promise<AccessIdentity | null>
  } = {},
) =>
  adminGate(request(pathname, options.headers), pathname, {
    dev: false,
    loadConfig: async () => options.config ?? CONFIG,
    verify: options.verify ?? (async () => IDENTITY),
  })

describe('every admin endpoint is behind the Access gate', () => {
  it('found the admin surface it claims to test', () => {
    expect(ENDPOINTS).toEqual(
      expect.arrayContaining([
        '/admin',
        '/api/admin/stats',
        '/api/admin/profiles',
        '/api/admin/org-requests',
        '/api/admin/org-request/sample',
        '/api/admin/blog-posts',
        '/api/admin/blog-post/sample',
      ]),
    )
  })

  it.each(ENDPOINTS)('%s is refused without a token', async (pathname) => {
    const response = await run(pathname)
    expect(response?.status).toBe(403)

    if (pathname.startsWith('/api/')) {
      expect(await response?.json()).toEqual({
        error: { code: 'FORBIDDEN', message: 'Not signed in to the admin area.' },
      })
    } else {
      expect(await response?.text()).toBe('Not signed in to the admin area.')
    }
  })

  it.each(ENDPOINTS)('%s is refused with a forged token', async (pathname) => {
    const response = await run(pathname, {
      headers: { 'Cf-Access-Jwt-Assertion': 'forged' },
      verify: async () => null,
    })
    expect(response?.status).toBe(403)
  })

  it.each(ENDPOINTS)('%s is refused when Access is unconfigured', async (pathname) => {
    const verify = vi.fn(async () => IDENTITY)
    const response = await run(pathname, { config: { teamDomain: '', aud: '' }, verify })

    expect(response?.status).toBe(403)
    // Unconfigured is decided before any token is looked at.
    expect(verify).not.toHaveBeenCalled()
  })

  it.each(ENDPOINTS)('%s is allowed with a verified token', async (pathname) => {
    expect(await run(pathname, { headers: { 'Cf-Access-Jwt-Assertion': 'good' } })).toBeNull()
  })
})
