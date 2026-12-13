/**
 * F-111: the widget is copied into somebody else's page, so escaping is the
 * feature. Every field here is either free text (display name) or comes from a
 * request (origin), and none of it may become markup.
 */

import { describe, expect, it } from 'vitest'
import {
  escapeXml,
  renderBadgeWidget,
  widgetSnippet,
  type WidgetInput,
} from '../../src/lib/growth/widget'

const base: WidgetInput = {
  handle: 'niraj',
  displayName: 'NIRAJ KAMDAR',
  level: 7,
  badges: 3,
  origin: 'https://giftro.fun',
}

describe('escapeXml', () => {
  it('escapes the five characters that change meaning', () => {
    expect(escapeXml(`<&>"'`)).toBe('&lt;&amp;&gt;&quot;&apos;')
  })
})

describe('renderBadgeWidget', () => {
  it('renders the handle, level and badge count with a link back', () => {
    const svg = renderBadgeWidget(base)
    expect(svg).toContain('@niraj')
    expect(svg).toContain('LVL 7 · 3 BADGES')
    expect(svg).toContain('href="https://giftro.fun/niraj"')
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).toContain('</svg>')
  })

  it('never lets a display name become markup', () => {
    const svg = renderBadgeWidget({
      ...base,
      displayName: `<script>alert("x")</script>`,
    })
    expect(svg).not.toContain('<script')
    expect(svg).toContain('&lt;script&gt;')
    expect(svg).toContain('&quot;')
  })

  it('escapes a hostile handle and origin in attributes too', () => {
    const svg = renderBadgeWidget({
      ...base,
      handle: 'evil" onload="alert(1)',
      origin: 'https://x/"><script>',
    })
    expect(svg).not.toContain('onload="alert')
    expect(svg).not.toContain('"><script>')
    expect(svg).toContain('&quot;')
  })

  it('clamps the numbers instead of trusting them', () => {
    const svg = renderBadgeWidget({ ...base, level: -4, badges: Number.NaN })
    expect(svg).toContain('LVL 0 · 0 BADGES')
    expect(renderBadgeWidget({ ...base, badges: 1 })).toContain('1 BADGE')
  })

  it('singularises the accessible label with the count', () => {
    expect(renderBadgeWidget({ ...base, badges: 1 })).toContain('1 badge"')
  })
})

describe('widgetSnippet', () => {
  it('is a plain anchor and image, with an escaped handle', () => {
    const snippet = widgetSnippet('https://giftro.fun', 'niraj')
    expect(snippet).toContain('href="https://giftro.fun/niraj"')
    expect(snippet).toContain('src="https://giftro.fun/api/widget/niraj.svg"')
    expect(snippet).not.toContain('<script')
  })
})
