// F-068: grouping badges by kind and by org, with counts and pagination. The
// grouping is what /badges renders, so the counts here are the page's numbers.

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { listBadgeKindGroups, listBadgeOrgGroups } from '../../src/lib/db/badge'
import { truncate } from '../helpers/api'
import { addTemplate, issue, seedProfile } from '../helpers/badge-seed'

const db = () => env.DB

const ORG_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const VIEWER_WALLET = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T'
const STRANGER_WALLET = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'

beforeEach(() => truncate(db()))

describe('badge collections (F-068)', () => {
  it('groups by kind with counts and keeps empty kinds', async () => {
    const org = await seedProfile('org-one', 'ORG')
    const award = await addTemplate(org, 'AWARD', 'WINNER')
    await addTemplate(org, 'MEMBERSHIP', 'CORE')
    const person = await seedProfile('person')

    await issue(award, { recipientProfileId: person.id })
    await issue(award, { recipientWallet: STRANGER_WALLET }, 'PENDING')

    expect(await listBadgeKindGroups(db())).toEqual([
      { kind: 'AWARD', templates: 1, issued: 2, claimed: 1 },
      { kind: 'MEMBERSHIP', templates: 1, issued: 0, claimed: 0 },
      { kind: 'ATTENDANCE', templates: 0, issued: 0, claimed: 0 },
    ])
  })

  it('groups by org, ordered by issuance and paginated', async () => {
    const busy = await seedProfile('busy-org', 'ORG', {}, ORG_WALLET)
    const quiet = await seedProfile('quiet-org', 'ORG', {}, VIEWER_WALLET)
    const busyTemplate = await addTemplate(busy, 'AWARD', 'A')
    await addTemplate(quiet, 'MEMBERSHIP', 'M')

    const first = await seedProfile('first')
    const second = await seedProfile('second')
    await issue(busyTemplate, { recipientProfileId: first.id })
    await issue(busyTemplate, { recipientProfileId: second.id })

    const page = await listBadgeOrgGroups(db(), { page: 1, pageSize: 1 })
    expect(page.total).toBe(2)
    expect(page.orgs).toHaveLength(1)
    expect(page.orgs[0]).toMatchObject({ handle: 'busy-org', templates: 1, issued: 2, claimed: 2 })

    const secondPage = await listBadgeOrgGroups(db(), { page: 2, pageSize: 1 })
    expect(secondPage.orgs[0]).toMatchObject({ handle: 'quiet-org', issued: 0 })
  })
})
