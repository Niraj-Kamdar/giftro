/**
 * The admin gate, as a decision rather than as middleware.
 *
 * The middleware wrapper only supplies `import.meta.env.DEV` and the Worker
 * bindings; every branch that can be got wrong is exercised here: unconfigured
 * fails closed, a missing or unverifiable token is refused, a verified one is
 * allowed, and the config is never even loaded when it cannot be needed (dev,
 * or a non-admin path) because this runs during static prerendering too.
 */

import { describe, expect, it, vi } from 'vitest'
import { adminGate, isAdminPath, type AdminGateOptions } from '../../src/lib/auth/adminGate'
import type { AccessConfig, AccessIdentity } from '../../src/lib/auth/access'

const CONFIG: AccessConfig = { teamDomain: 'giftro.cloudflareaccess.com', aud: 'admin-aud' }
const IDENTITY: AccessIdentity = { email: 'admin@giftro.fun', subject: 'admin-1' }

const request = (pathname: string, headers: HeadersInit = {}) =>
  new Request(`https://giftro.fun${pathname}`, { headers })

function gate(overrides: Partial<AdminGateOptions> = {}) {
  const loadConfig = vi.fn(async () => CONFIG)
  const verify = vi.fn(async () => IDENTITY)
  const options: AdminGateOptions = { dev: false, loadConfig, verify, ...overrides }
  return { run: (pathname: string, headers?: HeadersInit) => adminGate(request(pathname, headers), pathname, options), loadConfig, verify }
}

describe('isAdminPath', () => {
  it('covers both the page and the API, nested or not', () => {
    for (const path of ['/admin', '/admin/', '/admin/queue', '/api/admin', '/api/admin/stats']) {
      expect(isAdminPath(path), path).toBe(true)
    }
  })

  it('does not match a lookalike prefix', () => {
    for (const path of ['/administrator', '/api/administrate', '/', '/app', '/api/profile']) {
      expect(isAdminPath(path), path).toBe(false)
    }
  })
})

describe('adminGate', () => {
  it('lets a non-admin path through without loading any config', async () => {
    const { run, loadConfig } = gate()
    expect(await run('/api/profile')).toBeNull()
    expect(loadConfig).not.toHaveBeenCalled()
  })

  it('bypasses in dev without loading any config', async () => {
    const { run, loadConfig } = gate({ dev: true })
    expect(await run('/admin')).toBeNull()
    expect(loadConfig).not.toHaveBeenCalled()
  })

  it('fails closed when the deployment is unconfigured', async () => {
    for (const config of [
      { teamDomain: '', aud: '' },
      { teamDomain: CONFIG.teamDomain, aud: '' },
      { teamDomain: '', aud: CONFIG.aud },
    ]) {
      const { run } = gate({ loadConfig: async () => config })
      const response = await run('/admin')
      expect(response?.status).toBe(403)
      expect(await response?.text()).toContain('not configured')
    }
  })

  it('refuses a request with no token', async () => {
    const { run, verify } = gate()
    const response = await run('/admin')
    expect(response?.status).toBe(403)
    expect(verify).not.toHaveBeenCalled()
  })

  it('refuses a token that does not verify', async () => {
    const { run } = gate({ verify: async () => null })
    const response = await run('/admin', { 'Cf-Access-Jwt-Assertion': 'forged' })
    expect(response?.status).toBe(403)
  })

  it('allows a verified token and checks it against this application', async () => {
    const { run, verify } = gate()
    expect(await run('/admin', { 'Cf-Access-Jwt-Assertion': 'good' })).toBeNull()
    expect(verify).toHaveBeenCalledWith('good', CONFIG)
  })

  it('reads the token from the Access cookie too', async () => {
    const { run, verify } = gate()
    expect(await run('/api/admin/stats', { cookie: 'CF_Authorization=from-cookie' })).toBeNull()
    expect(verify).toHaveBeenCalledWith('from-cookie', CONFIG)
  })

  it('answers JSON for the API and text for the page', async () => {
    const { run } = gate()

    const api = await run('/api/admin/stats')
    expect(api?.headers.get('content-type')).toContain('application/json')
    expect(await api?.json()).toEqual({
      error: { code: 'FORBIDDEN', message: 'Not signed in to the admin area.' },
    })

    const page = await run('/admin')
    expect(page?.headers.get('content-type')).toContain('text/plain')
    expect(await page?.text()).toBe('Not signed in to the admin area.')
  })
})
