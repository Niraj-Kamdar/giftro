/**
 * F-136: the PWA files that are easy to break silently.
 *
 * A manifest with a missing icon does not fail a build; the browser just
 * declines to install, and nobody notices until a phone does. So this reads
 * the real manifest, checks the icon entries against the files on disk (PNG
 * magic included), and pins the service worker's one security property: it
 * never intercepts an API response.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '../..')
const PUBLIC = join(ROOT, 'public')

type ManifestIcon = { src: string; sizes: string; type: string; purpose?: string }
type Manifest = {
  name: string
  short_name: string
  start_url: string
  scope: string
  display: string
  theme_color: string
  background_color: string
  icons: ManifestIcon[]
}

const manifest = JSON.parse(
  readFileSync(join(PUBLIC, 'manifest.webmanifest'), 'utf8'),
) as Manifest

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

describe('web app manifest', () => {
  it('names the app and starts at the root', () => {
    expect(manifest.name).toBe('Giftro')
    expect(manifest.short_name).toBe('Giftro')
    expect(manifest.start_url).toBe('/')
    expect(manifest.scope).toBe('/')
    expect(manifest.display).toBe('standalone')
  })

  it('carries both theme colours the install UI reads', () => {
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i)
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i)
  })

  it('ships a 192 and a 512 icon, plus a maskable one', () => {
    const sizes = manifest.icons.map((icon) => icon.sizes)
    expect(sizes).toContain('192x192')
    expect(sizes).toContain('512x512')
    expect(manifest.icons.some((icon) => icon.purpose === 'maskable')).toBe(true)
  })

  it('every icon it names is a real PNG on disk', () => {
    for (const icon of manifest.icons) {
      const file = join(PUBLIC, icon.src.replace(/^\//, ''))
      expect(existsSync(file), `${icon.src} is missing`).toBe(true)
      expect(icon.type).toBe('image/png')
      const bytes = readFileSync(file).subarray(0, 8)
      expect(bytes.equals(PNG_MAGIC), `${icon.src} is not a PNG`).toBe(true)
    }
  })
})

describe('service worker', () => {
  const source = readFileSync(join(PUBLIC, 'sw.js'), 'utf8')

  it('exists at the origin the registration expects', () => {
    expect(existsSync(join(PUBLIC, 'sw.js'))).toBe(true)
  })

  it('never intercepts an API request', () => {
    // The guard is what keeps a per-wallet response out of the cache; without
    // it, a later reader could be served somebody else's data.
    expect(source).toContain("url.pathname.startsWith('/api/')")
    expect(source).toContain("url.pathname === '/api' || url.pathname.startsWith('/api/')")
  })

  it('only caches static assets, never HTML navigations', () => {
    // Navigations are network-only apart from the offline fallback.
    expect(source).toContain("request.mode === 'navigate'")
    expect(source).toContain("caches.match('/offline')")
    // The precache list is the shell, not pages that could carry a session.
    expect(source).not.toContain("'/app'")
    expect(source).not.toContain("'/' ,")
  })
})

describe('the document advertises the PWA', () => {
  const base = readFileSync(join(ROOT, 'src/layouts/Base.astro'), 'utf8')

  it('links the manifest, the icon set and the theme colour', () => {
    expect(base).toContain('rel="manifest" href="/manifest.webmanifest"')
    expect(base).toContain('href="/icons/apple-touch-icon.png"')
    expect(base).toContain('name="theme-color"')
    expect(base).toContain('name="color-scheme"')
  })

  it('registers the worker, and only in production', () => {
    expect(base).toContain("navigator.serviceWorker.register('/sw.js')")
    expect(base).toContain("location.protocol === 'https:'")
    expect(base).toContain("location.hostname !== 'localhost'")
  })
})
