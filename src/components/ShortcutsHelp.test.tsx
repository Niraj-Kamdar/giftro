import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ShortcutsHelp } from './ShortcutsHelp'

const press = (target: Element | Document, key: string) =>
  fireEvent.keyDown(target, { key })

describe('ShortcutsHelp', () => {
  afterEach(cleanup)

  it('opens on ? and lists the registered shortcuts', () => {
    render(<ShortcutsHelp />)
    expect(screen.queryByRole('dialog')).toBeNull()

    press(document, '?')

    const dialog = screen.getByRole('dialog', { name: /keyboard shortcuts/i })
    expect(dialog).toBeTruthy()
    expect(screen.getByText('Command palette')).toBeTruthy()
    expect(screen.getByText('Switch tab')).toBeTruthy()
  })

  it('closes on Escape and on a second ?', () => {
    render(<ShortcutsHelp />)

    press(document, '?')
    press(document, 'Escape')
    expect(screen.queryByRole('dialog')).toBeNull()

    press(document, '?')
    press(document, '?')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('ignores ? while the person is typing in a field', () => {
    render(
      <>
        <input aria-label="message" />
        <ShortcutsHelp />
      </>,
    )
    press(screen.getByLabelText('message'), '?')
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
