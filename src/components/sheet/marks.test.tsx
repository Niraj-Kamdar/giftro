import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { BRAND_PATHS, MARK_STROKE } from '../../lib/brand'
import { COMM_PRESETS } from '../../lib/sheet/view'
import { MARKS } from './marks'

const names = Object.keys(BRAND_PATHS)

describe('brand marks', () => {
  it('has a mark for every comm preset', () => {
    // A preset whose icon is missing here renders as a globe, which is how
    // YouTube and LinkedIn ended up sharing one.
    const missing = COMM_PRESETS.filter((preset) => !(preset.icon in BRAND_PATHS))

    expect(missing.map((preset) => preset.label)).toEqual([])
  })

  it('draws every mark as an outline, never a filled silhouette', () => {
    // The whole point of the geometry rewrite: filled marks read as solid
    // discs beside line-art icons and beside text.
    for (const name of names) {
      const Mark = MARKS[name]
      const { container, unmount } = render(<Mark />)
      const svg = container.querySelector('svg')

      expect(svg, name).not.toBeNull()
      expect(svg?.getAttribute('fill'), name).toBe('none')
      expect(svg?.getAttribute('stroke'), name).toBe('currentColor')
      expect(svg?.getAttribute('stroke-width'), name).toBe(String(MARK_STROKE))
      unmount()
    }
  })

  it('renders every path of a multi-part mark', () => {
    const { container } = render(MARKS.Globe({}))

    expect(container.querySelectorAll('path')).toHaveLength(BRAND_PATHS.Globe.length)
  })

  it('leaves the geometry on the 24-unit grid the canvas scales from', () => {
    for (const name of names) {
      const { container, unmount } = render(MARKS[name]({}))

      expect(container.querySelector('svg')?.getAttribute('viewBox'), name).toBe('0 0 24 24')
      unmount()
    }
  })
})
