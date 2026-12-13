/**
 * The page-level half of the edit gate. What matters here is as much what it
 * lets through as what it turns away: it runs in front of a page whose whole
 * job is to let the owner sign in, so anything stricter would lock the owner
 * out of their own editor.
 */

import { describe, expect, it } from 'vitest'
import { isSignedInNonOwner } from '../../src/lib/auth/ownership'
import { issueSession } from '../../src/lib/auth/session'

const SECRET = 'test-secret'
const OWNER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const STRANGER = '5FHwkrdxntdK24hgQU8qgBjn35Y1zwhz1GZwCkP2UJnM'

const config = { secret: SECRET }

/** The gate only ever reads the cookie, so a bare Request with one is enough. */
const requestSignedInAs = async (address: string, secret = SECRET) =>
  new Request('https://giftro.fun/niraj/edit', {
    headers: { cookie: `giftro-session=${await issueSession(address, secret)}` },
  })

const anonymousRequest = () => new Request('https://giftro.fun/niraj/edit')

describe('isSignedInNonOwner', () => {
  it('turns away a wallet that is signed in as somebody else', async () => {
    const request = await requestSignedInAs(STRANGER)
    expect(await isSignedInNonOwner({ id: 'p1', ownerId: OWNER }, request, config)).toBe(true)
  })

  it('lets the owner through', async () => {
    const request = await requestSignedInAs(OWNER)
    expect(await isSignedInNonOwner({ id: 'p1', ownerId: OWNER }, request, config)).toBe(false)
  })

  it('lets a signed-out visitor through — the owner arrives that way', async () => {
    expect(await isSignedInNonOwner({ id: 'p1', ownerId: OWNER }, anonymousRequest(), config)).toBe(false)
  })

  it('lets anyone through to an ownerless profile — the first save claims it', async () => {
    const request = await requestSignedInAs(STRANGER)
    expect(await isSignedInNonOwner({ id: 'p1', ownerId: null }, request, config)).toBe(false)
  })

  it('treats an unverifiable cookie as signed out, not as a stranger', async () => {
    // A token signed with a different secret proves nothing either way, and
    // the page it guards can recover from "signed out" but not from a redirect.
    const request = await requestSignedInAs(STRANGER, 'a-different-secret')
    expect(await isSignedInNonOwner({ id: 'p1', ownerId: OWNER }, request, config)).toBe(false)
  })
})
