import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ShareMenu } from './ShareMenu'

function openMenu() {
  fireEvent.click(screen.getByRole('button', { name: /share sheet/i }))
}

describe('ShareMenu', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('offers the link and an X intent once opened', () => {
    render(<ShareMenu url="giftro.fun/niraj" title="Niraj on Giftro" />)
    openMenu()

    expect(screen.getByRole('menu')).toBeTruthy()

    const x = screen.getByRole('menuitem', { name: /share on x/i })
    const href = new URL(x.getAttribute('href') ?? '')
    expect(href.origin + href.pathname).toBe('https://x.com/intent/post')
    expect(href.searchParams.get('url')).toBe('https://giftro.fun/niraj')
    expect(href.searchParams.get('text')).toBe('Niraj on Giftro')
  })

  it('offers a Telegram intent with the same canonical URL and text', () => {
    render(<ShareMenu url="giftro.fun/niraj" title="Niraj on Giftro" />)
    openMenu()

    const telegram = screen.getByRole('menuitem', { name: /share on telegram/i })
    const href = new URL(telegram.getAttribute('href') ?? '')
    expect(href.origin + href.pathname).toBe('https://t.me/share/url')
    expect(href.searchParams.get('url')).toBe('https://giftro.fun/niraj')
    expect(href.searchParams.get('text')).toBe('Niraj on Giftro')
  })

  it('copies the absolute link and says so', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    render(<ShareMenu url="giftro.fun/niraj" />)
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: /copy link/i }))

    expect(writeText).toHaveBeenCalledWith('https://giftro.fun/niraj')
    expect(await screen.findByText('LINK COPIED')).toBeTruthy()
  })

  it('copies a Discord-ready line rather than a bare URL', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    render(<ShareMenu url="giftro.fun/niraj" title="Niraj on Giftro" />)
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: /copy for discord/i }))

    expect(writeText).toHaveBeenCalledWith(
      '**Niraj on Giftro**\nhttps://giftro.fun/niraj',
    )
    expect(await screen.findByText('COPIED FOR DISCORD')).toBeTruthy()
  })

  it('copies an iframe snippet for embedding the sheet', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    render(<ShareMenu url="giftro.fun/niraj" title="Niraj on Giftro" />)
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: /copy embed/i }))

    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('src="https://giftro.fun/embed/niraj"'),
    )
    expect(await screen.findByText('EMBED COPIED')).toBeTruthy()
  })

  it('closes on Escape and returns focus to the trigger', () => {
    render(<ShareMenu url="giftro.fun/niraj" />)
    openMenu()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /share sheet/i }))
  })
})
