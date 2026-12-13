/**
 * F-144: what a feedback note may contain.
 *
 * The message keeps its newlines (unlike every other text field in the API),
 * so the cleaning rule and the cap are pinned here rather than assumed.
 */

import { describe, expect, it } from 'vitest'
import {
  FEEDBACK_MESSAGE_MAX,
  parseFeedbackBody,
  profileHandleFromPage,
} from '../../src/lib/validation/feedback'

describe('parseFeedbackBody', () => {
  it('accepts a trimmed message and a page path', () => {
    const parsed = parseFeedbackBody({ message: '  the mint tab is blank \n ', page: '/niraj/edit' })
    expect(parsed).toEqual({
      ok: true,
      value: { message: 'the mint tab is blank', page: '/niraj/edit' },
    })
  })

  it('keeps line breaks but strips control characters', () => {
    const parsed = parseFeedbackBody({
      message: 'steps:\r\n1. open\u0000 the tab\r\n2. nothing',
      page: '/',
    })
    expect(parsed.ok && parsed.value.message).toBe('steps:\n1. open the tab\n2. nothing')
  })

  it('requires both fields', () => {
    expect(parseFeedbackBody({})).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        { field: 'message', reason: 'REQUIRED' },
        { field: 'page', reason: 'REQUIRED' },
      ]),
    })
  })

  it('rejects an empty or over-long message', () => {
    expect(parseFeedbackBody({ message: '   ', page: '/' })).toMatchObject({
      ok: false,
      errors: [{ field: 'message', reason: 'EMPTY' }],
    })
    expect(
      parseFeedbackBody({ message: 'x'.repeat(FEEDBACK_MESSAGE_MAX + 1), page: '/' }),
    ).toMatchObject({ ok: false, errors: [{ field: 'message', reason: 'TOO_LONG' }] })
  })

  it('rejects a non-string message', () => {
    expect(parseFeedbackBody({ message: 42, page: '/' })).toMatchObject({
      ok: false,
      errors: [{ field: 'message', reason: 'EXPECTED_STRING' }],
    })
  })

  it('rejects a page that is not a path', () => {
    expect(parseFeedbackBody({ message: 'hi', page: 'https://example.com' })).toMatchObject({
      ok: false,
      errors: [{ field: 'page', reason: 'EXPECTED_PATH' }],
    })
  })

  it('rejects a body that is not an object at all', () => {
    expect(parseFeedbackBody('hello')).toMatchObject({ ok: false })
    expect(parseFeedbackBody(null)).toMatchObject({ ok: false })
  })
})

describe('profileHandleFromPage', () => {
  it('names the profile a page is about', () => {
    expect(profileHandleFromPage('/niraj')).toBe('niraj')
    expect(profileHandleFromPage('/niraj/edit')).toBe('niraj')
    expect(profileHandleFromPage('/NIRAJ?tab=quests')).toBe('niraj')
  })

  it('names nothing for the root, a reserved route or an API path', () => {
    expect(profileHandleFromPage('/')).toBeNull()
    expect(profileHandleFromPage('/app')).toBeNull()
    expect(profileHandleFromPage('/help/minting')).toBeNull()
    expect(profileHandleFromPage('/api/og/niraj.png')).toBeNull()
  })
})
