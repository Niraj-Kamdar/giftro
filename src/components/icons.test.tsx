import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { COMMS, MARKS, MARK_STROKE, MARK_VIEWBOX } from '../lib/comms'
import { Icon, MarkIcon } from './icons'

describe('MarkIcon', () => {
  it('draws every path in the mark', () => {
    const { container } = render(<MarkIcon mark={MARKS.Globe} />)
    expect(container.querySelectorAll('path')).toHaveLength(MARKS.Globe.paths.length)
  })

  it('fills a logo with currentColor so it inherits the accent around it', () => {
    const { container } = render(<MarkIcon mark={MARKS.GithubMark} />)
    const svg = container.querySelector('svg')!

    expect(svg.getAttribute('fill')).toBe('currentColor')
    expect(svg.getAttribute('stroke')).toBeNull()
  })

  it('strokes a generic icon at lucide weight, so it sits beside one cleanly', () => {
    const { container } = render(<MarkIcon mark={MARKS.Mail} />)
    const svg = container.querySelector('svg')!

    expect(svg.getAttribute('fill')).toBe('none')
    expect(svg.getAttribute('stroke')).toBe('currentColor')
    expect(svg.getAttribute('stroke-width')).toBe(String(MARK_STROKE))
  })

  it('renders on the grid both renderers scale by', () => {
    for (const mark of Object.values(MARKS)) {
      const { container, unmount } = render(<MarkIcon mark={mark} />)
      expect(container.querySelector('svg')!.getAttribute('viewBox')).toBe(
        `0 0 ${MARK_VIEWBOX} ${MARK_VIEWBOX}`,
      )
      unmount()
    }
  })
})

describe('Icon', () => {
  it('resolves a mark by name, which is how a stored icon string reaches it', () => {
    const { container } = render(<Icon name="GithubMark" />)
    expect(container.querySelectorAll('path')).toHaveLength(MARKS.GithubMark.paths.length)
  })

  it('renders something for every comm rather than an empty box', () => {
    for (const spec of COMMS) {
      const { container, unmount } = render(<Icon name={spec.mark.name} />)
      expect(container.querySelector('svg')).not.toBeNull()
      unmount()
    }
  })

  it('falls back rather than throwing on a name nothing defines', () => {
    const { container } = render(<Icon name="NotAnIcon" />)
    expect(container.querySelector('svg')).not.toBeNull()
  })
})
