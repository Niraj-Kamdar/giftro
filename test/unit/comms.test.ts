import { describe, expect, it } from 'vitest'
import { COMMS, commHref, commMark, commSpec, MARKS, normalizeComm } from '../../src/lib/comms'
import { MAX_COMMS, parseProfilePatch } from '../../src/lib/validation/profile'

/** Reasons keyed by field, so assertions read as "what was wrong with what". */
const reasons = (result: { ok: boolean; errors?: { field: string; reason: string }[] }) =>
  Object.fromEntries((result.errors ?? []).map((error) => [error.field, error.reason]))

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

describe('normalizeComm', () => {
  it('canonicalises a known label, its casing and its aliases', () => {
    expect(normalizeComm({ label: 'twitter', handle: '0xkniraj' })).toEqual({
      ok: true,
      value: { label: 'X', handle: '0xkniraj' },
    })
    expect(normalizeComm({ label: 'Email', handle: 'gm@niraj.dev' })).toEqual({
      ok: true,
      value: { label: 'MAIL', handle: 'gm@niraj.dev' },
    })
    expect(normalizeComm({ label: ' github ', handle: 'octocat' })).toEqual({
      ok: true,
      value: { label: 'GITHUB', handle: 'octocat' },
    })
  })

  // The user's own network is not ours to rename or to police: only the
  // surrounding space goes.
  it('keeps an unknown label as trimmed, and only trims its handle', () => {
    expect(
      normalizeComm({ label: '  Mastodon ', handle: '  @someone@mastodon.social  ' }),
    ).toEqual({
      ok: true,
      value: { label: 'Mastodon', handle: '@someone@mastodon.social' },
    })
  })

  it('accepts a GitHub login and refuses what GitHub cannot serve', () => {
    expect(normalizeComm({ label: 'GITHUB', handle: '@Niraj-Kamdar' })).toEqual({
      ok: true,
      value: { label: 'GITHUB', handle: 'Niraj-Kamdar' },
    })

    for (const handle of ['-niraj', 'niraj-', 'ni raj', 'niraj/extra', 'a'.repeat(40)]) {
      expect(normalizeComm({ label: 'GITHUB', handle })).toEqual({
        ok: false,
        problem: { field: 'handle', reason: 'INVALID_GITHUB_HANDLE' },
      })
    }
  })

  it('accepts an X handle up to 15 and refuses anything X cannot serve', () => {
    expect(normalizeComm({ label: 'X', handle: '@0xkniraj' })).toEqual({
      ok: true,
      value: { label: 'X', handle: '0xkniraj' },
    })
    expect(normalizeComm({ label: 'x', handle: 'a'.repeat(15) }).ok).toBe(true)

    for (const handle of ['a'.repeat(16), 'dot.name', 'name with space', 'dash-name']) {
      expect(normalizeComm({ label: 'X', handle })).toEqual({
        ok: false,
        problem: { field: 'handle', reason: 'INVALID_X_HANDLE' },
      })
    }
  })

  it('accepts a Telegram username in its length and charset', () => {
    expect(normalizeComm({ label: 'TELEGRAM', handle: '@kniraj' })).toEqual({
      ok: true,
      value: { label: 'TELEGRAM', handle: 'kniraj' },
    })
    expect(normalizeComm({ label: 'telegram', handle: 'under_score' }).ok).toBe(true)

    for (const handle of ['abc', 'a'.repeat(33), 'hyphen-name', 'has space']) {
      expect(normalizeComm({ label: 'TELEGRAM', handle })).toEqual({
        ok: false,
        problem: { field: 'handle', reason: 'INVALID_TELEGRAM_HANDLE' },
      })
    }
  })

  it('accepts a site as a URL or a bare hostname, and nothing else', () => {
    for (const handle of [
      'niraj.dev',
      'www.niraj.dev/about',
      'https://niraj.dev/about?x=1',
      'http://localhost:4321',
    ]) {
      expect(normalizeComm({ label: 'SITE', handle })).toEqual({
        ok: true,
        value: { label: 'SITE', handle },
      })
    }

    for (const handle of ['niraj', 'ftp://niraj.dev', 'javascript:alert(1)', 'niraj dev']) {
      expect(normalizeComm({ label: 'SITE', handle })).toEqual({
        ok: false,
        problem: { field: 'handle', reason: 'INVALID_URL' },
      })
    }
  })

  it('lowercases an on-chain name, which is case-insensitive by nature', () => {
    expect(normalizeComm({ label: 'sns', handle: '@Niraj.SOL' })).toEqual({
      ok: true,
      value: { label: 'SNS', handle: 'niraj.sol' },
    })
    expect(normalizeComm({ label: 'ENS', handle: 'Niraj.ETH/' })).toEqual({
      ok: true,
      value: { label: 'ENS', handle: 'niraj.eth' },
    })
  })

  it('leaves mail alone: an address is not validated here', () => {
    expect(normalizeComm({ label: 'MAIL', handle: 'gm@niraj.dev' })).toEqual({
      ok: true,
      value: { label: 'MAIL', handle: 'gm@niraj.dev' },
    })
  })

  it('is wired into the profile API, pointing at the offending index', () => {
    const result = parseProfilePatch({
      comms: [
        { label: 'twitter', handle: '@0xkniraj' },
        { label: 'email', handle: 'gm@niraj.dev' },
      ],
    })
    expect(result.ok && result.value.comms).toEqual([
      { label: 'X', handle: '0xkniraj' },
      { label: 'MAIL', handle: 'gm@niraj.dev' },
    ])

    expect(reasons(parseProfilePatch({ comms: [{ label: 'github', handle: 'not a login' }] })))
      .toEqual({ 'comms[0].handle': 'INVALID_GITHUB_HANDLE' })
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
