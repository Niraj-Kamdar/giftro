// The placeholder vocabulary: what a skeleton announces, and what it must not.

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Skeleton, SkeletonRows, SkeletonText } from './Skeleton'

afterEach(cleanup)

describe('Skeleton', () => {
  it('is hidden from assistive tech when it carries no information', () => {
    const { container } = render(<Skeleton className="h-4 w-10" />)
    const block = container.firstElementChild!
    expect(block.getAttribute('aria-hidden')).toBe('true')
    expect(block.className).toContain('skeleton')
    expect(block.className).toContain('h-4')
  })

  it('is a status with a name when it is the loading state', () => {
    render(<Skeleton label="Loading your giftro" />)
    expect(screen.getByRole('status', { name: 'Loading your giftro' })).toBeTruthy()
  })

  it('draws a short last line for a paragraph and a row per result', () => {
    const { container: text } = render(<SkeletonText lines={4} />)
    expect(text.querySelectorAll('.skeleton')).toHaveLength(4)
    expect(text.querySelectorAll('.skeleton')[3].className).toContain('w-2/3')

    const { container: rows } = render(<SkeletonRows rows={5} />)
    // Each row is a mark plus two lines.
    expect(rows.querySelectorAll('.skeleton')).toHaveLength(15)
  })
})
