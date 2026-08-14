import { describe, expect, it } from 'vitest'
import { COMMS, commHref, commMark, commSpec, MARKS } from '../../src/lib/comms'
import { MAX_COMMS } from '../../src/lib/validation/profile'

describe('commHref', () => {
  it('rebuilds the URL from the label, since the column stores a bare handle', () => {
    expect(commHref({ label: 'GITHUB', handle: 'Niraj-Kamdar' })).toBe(
      'https://github.com/Niraj-Kamdar',
    )
    expect(commHref({ label: 'X', handle: '0xkniraj' })).toBe('https://x.com/0xkniraj')
    expect(commHref({ label: 'TELEGRAM', handle: 'kniraj' })).toBe('https://t.me/kniraj')
  })

  it('matches the label case-insensitively and tolerates a leading @', () => {
    expect(commHref({ label: 'github', handle: '@Niraj-Kamdar' })).toBe(
      'https://github.com/Niraj-Kamdar',
    )
  })

  it('follows an alias to the row that replaced it', () => {
    // Rows saved before the rename carry TWITTER; the X row owns the URL rule.
    expect(commHref({ label: 'TWITTER', handle: '0xkniraj' })).toBe('https://x.com/0xkniraj')
    expect(commHref({ label: 'EMAIL', handle: 'gm@niraj.dev' })).toBe('mailto:gm@niraj.dev')
  })

  it('makes mail a mailto', () => {
    expect(commHref({ label: 'MAIL', handle: 'gm@niraj.dev' })).toBe('mailto:gm@niraj.dev')
  })

  it('links a bare domain under an unrecognised label', () => {
    expect(commHref({ label: 'SITE', handle: 'niraj.dev' })).toBe('https://niraj.dev')
  })

  it('refuses to invent a resolver for on-chain names', () => {
    // SNS and ENS resolve on-chain and have no canonical web page. Guessing one
    // would point our users at a third party we did not choose.
    expect(commHref({ label: 'SNS', handle: 'niraj.sol' })).toBeNull()
    expect(commHref({ label: 'ENS', handle: 'niraj.eth' })).toBeNull()
  })

  it('leaves a handle that is already a URL alone', () => {
    expect(commHref({ label: 'SITE', handle: 'https://niraj.dev/about' })).toBe(
      'https://niraj.dev/about',
    )
  })

  it('renders as text when there is nothing addressable', () => {
    expect(commHref({ label: 'DISCORD', handle: 'someuser' })).toBeNull()
    expect(commHref({ label: 'SITE', handle: '   ' })).toBeNull()
  })
})

describe('commMark', () => {
  it('resolves the mark from the label, ignoring a stale stored component name', () => {
    // Rows written before the marks existed carry `Github` / `Twitter` / `Send`.
    // Those components are gone; the label still says what to draw.
    expect(commMark({ label: 'GITHUB', icon: 'Github' })).toBe(MARKS.GithubMark)
    expect(commMark({ label: 'X', icon: 'Twitter' })).toBe(MARKS.XMark)
    expect(commMark({ label: 'TELEGRAM', icon: 'Send' })).toBe(MARKS.TelegramMark)
  })

  it('gives YouTube and LinkedIn their own marks rather than a globe', () => {
    expect(commMark({ label: 'YOUTUBE' })).toBe(MARKS.YoutubeMark)
    expect(commMark({ label: 'LINKEDIN' })).toBe(MARKS.LinkedinMark)
  })

  it('covers the networks added for reach outside crypto', () => {
    expect(commMark({ label: 'FACEBOOK' })).toBe(MARKS.FacebookMark)
    expect(commMark({ label: 'TIKTOK' })).toBe(MARKS.TiktokMark)
  })

  it('falls back to the stored icon, then a globe, for an unknown label', () => {
    expect(commMark({ label: 'MASTODON', icon: 'Globe' })).toBe(MARKS.Globe)
    expect(commMark({ label: 'MASTODON' })).toBe(MARKS.Globe)
  })

  it('matches labels case-insensitively, as commHref does', () => {
    expect(commMark({ label: 'github' })).toBe(MARKS.GithubMark)
  })
})

describe('COMMS', () => {
  it('leads with the networks that carry weight in crypto', () => {
    expect(COMMS.slice(0, 3).map((spec) => spec.label)).toEqual(['X', 'TELEGRAM', 'GITHUB'])
  })

  it('gives every row a URL rule, so none renders as a dead chip', () => {
    // Probed with each row's own placeholder, since that is the shape the form
    // asks for — SITE resolves a bare domain, not a bare word. SNS and ENS
    // resolve on-chain and are meant to stay text.
    const textOnly = new Set(['SNS', 'ENS'])
    const unresolvable = COMMS.filter(
      (spec) =>
        !textOnly.has(spec.label) &&
        commHref({ label: spec.label, handle: spec.placeholder }) === null,
    ).map((spec) => spec.label)

    expect(unresolvable).toEqual([])
  })

  it('has a mark of its own for every row — only SITE is a globe', () => {
    const globes = COMMS.filter((spec) => spec.mark === MARKS.Globe).map((spec) => spec.label)
    expect(globes).toEqual(['SITE'])
  })

  it('fits inside MAX_COMMS, so every row the form shows can be saved', () => {
    expect(COMMS.length).toBeLessThanOrEqual(MAX_COMMS)
  })

  it('has unique labels, since a label is the key everything else resolves by', () => {
    expect(new Set(COMMS.map((spec) => spec.label)).size).toBe(COMMS.length)
  })

  it('resolves an alias to its row without shadowing a real label', () => {
    expect(commSpec('twitter')?.label).toBe('X')
    expect(commSpec('MASTODON')).toBeUndefined()
  })
})

describe('MARKS', () => {
  it('names every mark after its own key, which is what the canvas looks up', () => {
    for (const [key, mark] of Object.entries(MARKS)) expect(mark.name).toBe(key)
  })

  it('has geometry for every mark', () => {
    for (const mark of Object.values(MARKS)) {
      expect(mark.paths.length).toBeGreaterThan(0)
      for (const path of mark.paths) expect(path).toMatch(/^[Mm]/)
    }
  })

  it('fills the brand logos and strokes only the generic icons', () => {
    // Outlined logos were what made GitHub unreadable at the 14px the comms
    // rail draws it at. Globe and Mail are categories, not logos.
    const stroked = Object.values(MARKS)
      .filter((mark) => mark.mode === 'stroke')
      .map((mark) => mark.name)

    expect(stroked).toEqual(['Globe', 'Mail'])
  })
})
