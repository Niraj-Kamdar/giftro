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

const request = (pathname: string, init: RequestInit = {}) =>
  new Request(`https://giftro.fun${pathname}`, init)

function gate(overrides: Partial<AdminGateOptions> = {}) {
  const loadConfig = vi.fn(async () => CONFIG)
  const verify = vi.fn(async () => IDENTITY)
  const options: AdminGateOptions = { dev: false, loadConfig, verify, ...overrides }
  return {
    run: (pathname: string, init?: RequestInit) =>
      adminGate(request(pathname, init), pathname, options),
    loadConfig,
    verify,
  }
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
    const response = await run('/admin', { headers: { 'Cf-Access-Jwt-Assertion': 'forged' } })
    expect(response?.status).toBe(403)
  })

  it('allows a verified token and checks it against this application', async () => {
    const { run, verify } = gate()
    expect(await run('/admin', { headers: { 'Cf-Access-Jwt-Assertion': 'good' } })).toBeNull()
    expect(verify).toHaveBeenCalledWith('good', CONFIG)
  })

  it('reads the token from the Access cookie too', async () => {
    const { run, verify } = gate()
    expect(
      await run('/api/admin/stats', { headers: { cookie: 'CF_Authorization=from-cookie' } }),
    ).toBeNull()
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

// Access proves who is asking, not that they meant to ask: a page on another
// site can still make the browser POST with the admin's Access cookie. The
// Origin check is the half that refuses that, so it gets its own coverage.
describe('admin CSRF (Origin)', () => {
  const token = { 'Cf-Access-Jwt-Assertion': 'good' }

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'refuses a %s from another origin even with a verified token',
    async (method) => {
      const { run } = gate()
      const response = await run('/api/admin/org-request/sample', {
        method,
        headers: { ...token, origin: 'https://evil.example' },
      })

      expect(response?.status).toBe(403)
      expect(await response?.json()).toEqual({
        error: { code: 'FORBIDDEN', message: 'Cross-origin admin request refused.' },
      })
    },
  )

  it('refuses a state-changing request that does not say where it came from', async () => {
    const { run } = gate()
    const response = await run('/api/admin/blog-post/sample', { method: 'POST', headers: token })
    expect(response?.status).toBe(403)
  })

  it('allows a same-origin state-changing request through the gate', async () => {
    const { run } = gate()
    expect(
      await run('/api/admin/blog-post/sample', {
        method: 'POST',
        headers: { ...token, origin: 'https://giftro.fun' },
      }),
    ).toBeNull()
  })

  it('does not demand an Origin on a safe method', async () => {
    const { run } = gate()
    expect(await run('/api/admin/stats', { headers: token })).toBeNull()
  })

  it('applies in dev too, since it is about the browser not the environment', async () => {
    const { run, loadConfig } = gate({ dev: true })
    const response = await run('/api/admin/stats', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    })

    expect(response?.status).toBe(403)
    expect(loadConfig).not.toHaveBeenCalled()
  })
})
