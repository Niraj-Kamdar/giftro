/**
 * F-139: the sheet header under RTL.
 *
 * jsdom has no layout engine, so it cannot prove that a row visually mirrors.
 * What it can prove is the two things the mirror depends on: the document
 * carries the direction the locale resolves to, and the markup uses logical
 * utilities (which follow that direction) rather than physical ones (which
 * ignore it). The second half is the same scanner the repo-wide guard uses,
 * applied to what React actually rendered.
 */

import { cleanup, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { dirForLocale, htmlAttributes } from '../../i18n'
import type { Profile } from '../../lib/db/profile'
import { deriveProgression } from '../../lib/sheet/view'
import { physicalTokens } from '../../../test/helpers/rtl'
import { IdentityBlock } from './panels'

const FIXED = '2026-08-01T00:00:00.000Z'

const profile: Profile = {
  id: 'p1',
  handle: 'demo-dev',
  kind: 'USER',
  displayName: 'DEMO DEV',
  title: 'BUILDER',
  bio: 'Ships small things.',
  pronouns: 'they/them',
  seed: 7,
  joinedOn: '2021-03-01',
  comms: [
    { label: 'X', handle: 'demo_dev', tone: 'sky' },
    { label: 'GITHUB', handle: 'demo-dev', tone: 'lavender' },
  ],
  bannerConfig: null,
  bannerUrl: null,
  ogUrl: null,
  ownerId: null,
  mint: null,
  rev: 1,
  createdAt: FIXED,
  updatedAt: FIXED,
}

const rtl = ({ children }: { children: ReactNode }) => <div dir="rtl">{children}</div>

afterEach(() => {
  cleanup()
  document.documentElement.removeAttribute('dir')
  document.documentElement.removeAttribute('lang')
})

describe('sheet header in RTL', () => {
  it('renders under the direction the Arabic locale resolves to', () => {
    const { lang, dir } = htmlAttributes('ar')
    document.documentElement.lang = lang
    document.documentElement.dir = dir

    render(
      <IdentityBlock
        profile={profile}
        progression={deriveProgression([])}
        url="https://giftro.fun/demo-dev"
      />,
      {
        wrapper: rtl,
      },
    )

    expect(document.documentElement.dir).toBe(dirForLocale('ar'))
    expect(document.documentElement.dir).toBe('rtl')
    expect(document.documentElement.lang).toBe('ar')
  })

  it('keeps the name and pronouns on logical inline sides', () => {
    const { container } = render(
      <IdentityBlock
        profile={profile}
        progression={deriveProgression([])}
        url="https://giftro.fun/demo-dev"
      />,
      { wrapper: rtl },
    )

    // The pronouns follow the name with a start-side gap: under RTL that is a
    // gap on the right of the name, not a fixed left margin.
    const pronouns = Array.from(container.querySelectorAll('span')).find(
      (node) => node.textContent === 'they/them',
    )
    expect(pronouns?.className).toContain('ms-3')
    expect(pronouns?.className).not.toContain('ml-')
  })

  it('renders no physical-direction utility at all', () => {
    const { container } = render(
      <IdentityBlock
        profile={profile}
        progression={deriveProgression([])}
        url="https://giftro.fun/demo-dev"
      />,
      { wrapper: rtl },
    )

    expect(physicalTokens(container.innerHTML)).toEqual([])
  })
})
