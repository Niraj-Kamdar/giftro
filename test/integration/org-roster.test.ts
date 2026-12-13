// F-041: the roster the org detail page renders -- `org_member` plus the owner
// wallet, which is where OWNER actually comes from (0011).

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { getOrgRoster, insertOrgMember } from '../../src/lib/db/badge'
import { truncate } from '../helpers/api'
import { day, seedProfile } from '../helpers/badge-seed'

const db = () => env.DB

const ORG_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const MEMBER_WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'
const VIEWER_WALLET = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T'

beforeEach(() => truncate(db()))

describe('org roster (F-041)', () => {
  it('lists the owner separately from invited members', async () => {
    const org = await seedProfile('team', 'ORG', {}, ORG_WALLET)
    // A row naming the owner's own wallet is legal (0011 reserves OWNER for a
    // future transfer); whatever role it carries, it must not be listed twice.
    await insertOrgMember(db(), org.id, ORG_WALLET, 'ISSUER', ORG_WALLET, day(1))
    await insertOrgMember(db(), org.id, MEMBER_WALLET, 'ISSUER', ORG_WALLET, day(2))
    await insertOrgMember(db(), org.id, VIEWER_WALLET, 'VIEWER', ORG_WALLET, day(3))

    const roster = await getOrgRoster(db(), org)

    expect(roster.ownerWallet).toBe(ORG_WALLET)
    // The owner's own org_member row is legal but must not be counted twice.
    expect(roster.members.map((member) => [member.wallet, member.role])).toEqual([
      [MEMBER_WALLET, 'ISSUER'],
      [VIEWER_WALLET, 'VIEWER'],
    ])
  })

  it('keeps an ownerless org honest: no owner, members still listed', async () => {
    const org = await seedProfile('ownerless', 'ORG')
    await insertOrgMember(db(), org.id, MEMBER_WALLET, 'ISSUER', ORG_WALLET, day(1))

    const roster = await getOrgRoster(db(), org)

    expect(roster.ownerWallet).toBeNull()
    expect(roster.members).toHaveLength(1)
  })
})
