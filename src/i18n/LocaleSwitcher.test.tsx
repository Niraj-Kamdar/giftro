import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocaleSwitcher } from './LocaleSwitcher'

const clearLocaleCookie = () => {
  document.cookie = 'giftro.locale=; Max-Age=0; Path=/'
}

describe('LocaleSwitcher', () => {
  afterEach(() => {
    cleanup()
    clearLocaleCookie()
    document.documentElement.lang = ''
    document.documentElement.dir = ''
  })

  it('writes the cookie and direction, reloads, and keeps the URL', () => {
    const reload = vi.fn()
    const url = window.location.href

    render(<LocaleSwitcher locale="en" label="Switch language to العربية" reload={reload} />)
    fireEvent.click(screen.getByRole('button', { name: /switch language/i }))

    expect(document.cookie).toContain('giftro.locale=ar')
    expect(document.documentElement.lang).toBe('ar')
    expect(document.documentElement.dir).toBe('rtl')
    expect(reload).toHaveBeenCalledTimes(1)
    // No navigation, no query string, no history entry: the URL is untouched.
    expect(window.location.href).toBe(url)
  })

  it('offers English when the page is Arabic', () => {
    render(<LocaleSwitcher locale="ar" label="Switch language to English" reload={() => {}} />)
    const button = screen.getByRole('button')
    expect(button.textContent).toBe('EN')
    expect(button.getAttribute('lang')).toBe('en')
  })

  it('switches back from Arabic to English', () => {
    const reload = vi.fn()
    render(<LocaleSwitcher locale="ar" label="Switch language to English" reload={reload} />)
    fireEvent.click(screen.getByRole('button'))

    expect(document.cookie).toContain('giftro.locale=en')
    expect(document.documentElement.dir).toBe('ltr')
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
