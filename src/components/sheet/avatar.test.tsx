import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Avatar } from './avatar'

afterEach(cleanup)

describe('Avatar', () => {
  it('draws the seeded glyph when there is no uploaded portrait', () => {
    const { container } = render(<Avatar seed={7} level={3} pct={0.4} />)

    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('shows the uploaded portrait in place of the glyph', () => {
    const { container } = render(
      <Avatar seed={7} level={3} pct={0.4} src="/media/profiles/demo/avatar-abc.png" />,
    )

    const image = container.querySelector('img')
    expect(image).not.toBeNull()
    expect(image!.getAttribute('src')).toBe('/media/profiles/demo/avatar-abc.png')
    // The ring stays; only the face inside the hex is replaced.
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('falls back to the glyph when the stored URL no longer loads', () => {
    // The URL lives in opaque JSON, so a dead link is reachable without a bug.
    const { container } = render(
      <Avatar seed={7} level={3} pct={0.4} src="/media/profiles/demo/avatar-gone.png" />,
    )

    fireEvent.error(container.querySelector('img')!)

    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('tries a replacement URL after one failed', () => {
    const { container, rerender } = render(
      <Avatar seed={7} level={3} pct={0.4} src="/media/profiles/demo/avatar-gone.png" />,
    )
    fireEvent.error(container.querySelector('img')!)

    rerender(<Avatar seed={7} level={3} pct={0.4} src="/media/profiles/demo/avatar-new.png" />)

    expect(container.querySelector('img')?.getAttribute('src')).toBe(
      '/media/profiles/demo/avatar-new.png',
    )
  })

  it('keeps the level plate unless it is explicitly dropped', () => {
    const { container, rerender } = render(<Avatar seed={7} level={3} pct={0.4} />)
    expect(container.textContent).toContain('LVL 3')

    rerender(<Avatar seed={7} level={3} pct={0.4} label={null} />)
    expect(container.textContent).not.toContain('LVL 3')
  })
})
