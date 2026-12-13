import { describe, expect, it } from 'vitest'
import { commRows, commsForSave, identityForSave } from '../../src/components/forms/draft'
import { COMMS } from '../../src/lib/comms'

describe('commRows', () => {
  it('offers every preset as a row, so nothing has to be added before it can be filled', () => {
    expect(commRows([]).map((row) => row.label)).toEqual(COMMS.map((preset) => preset.label))
  })

  it('starts every row blank for a profile with no comms', () => {
    expect(commRows([]).every((row) => row.handle === '')).toBe(true)
  })

  it('carries existing handles onto their rows', () => {
    const rows = commRows([{ label: 'GITHUB', handle: 'Niraj-Kamdar' }])

    expect(rows.find((row) => row.label === 'GITHUB')?.handle).toBe('Niraj-Kamdar')
    expect(rows.find((row) => row.label === 'X')?.handle).toBe('')
  })

  it('puts rows in preset order regardless of how they were stored', () => {
    const rows = commRows([
      { label: 'FACEBOOK', handle: 'someone' },
      { label: 'X', handle: '0xkniraj' },
    ])

    expect(rows.findIndex((row) => row.label === 'X')).toBeLessThan(
      rows.findIndex((row) => row.label === 'FACEBOOK'),
    )
  })

  it('matches a stored label case-insensitively', () => {
    expect(commRows([{ label: 'github', handle: 'x' }]).find((r) => r.label === 'GITHUB')?.handle)
      .toBe('x')
  })

  it('keeps a stored comm whose label is not a preset rather than dropping it', () => {
    const rows = commRows([{ label: 'MASTODON', handle: '@me@fosstodon.org', icon: 'Globe' }])

    expect(rows.at(-1)).toEqual({
      label: 'MASTODON',
      handle: '@me@fosstodon.org',
      icon: 'Globe',
    })
  })

  it('stops writing a component name into the row', () => {
    // `icon` used to be persisted, which coupled a database row to a React
    // module name. The label is enough — see commMark.
    expect(commRows([]).every((row) => row.icon === undefined)).toBe(true)
  })
})

describe('commsForSave', () => {
  it('drops the rows left blank, which is how the form says "skip this one"', () => {
    const saved = commsForSave(commRows([{ label: 'X', handle: '0xkniraj' }]))

    expect(saved).toEqual([{ label: 'X', handle: '0xkniraj', tone: 'sky' }])
  })

  it('treats a whitespace-only handle as blank', () => {
    expect(commsForSave([{ label: 'X', handle: '   ' }])).toEqual([])
  })

  it('never sends more than the preset list, so a full form still validates', () => {
    const filled = commRows([]).map((row) => ({ ...row, handle: 'someone' }))

    expect(commsForSave(filled)).toHaveLength(COMMS.length)
  })
})

describe('identityForSave', () => {
  it('turns the optional blanks into the nulls D1 stores', () => {
    const saved = identityForSave({
      displayName: '  Niraj Kamdar  ',
      title: '   ',
      bio: '',
      joinedOn: '2021-03-14',
      comms: commRows([]),
      skills: [],
    })

    expect(saved).toEqual({
      displayName: 'Niraj Kamdar',
      title: null,
      bio: null,
      joinedOn: '2021-03-14',
      skills: [],
      comms: [],
      // F-014/F-015: absent draft fields save as "not saying", not undefined.
      pronouns: null,
      location: null,
      timezone: null,
      availability: null,
    })
  })
})
