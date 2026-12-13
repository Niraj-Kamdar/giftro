// F-048 and F-052: badge-based discovery and the availability filter, through
// both the db layer and the HTTP handler. The property that matters is that
// the total describes the filtered set -- only claimed badges count, a pending
// or revoked one is not on a sheet.

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { revokeBadge } from '../../src/lib/db/badge'
import { searchProfiles } from '../../src/lib/db/search'
import { handleSearchProfiles } from '../../src/lib/api/search'
import { expectStatus, truncate, type ApiErrorBody } from '../helpers/api'
import { addTemplate, issue, seedProfile, T0 } from '../helpers/badge-seed'

const db = () => env.DB

const STRANGER_WALLET = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'

beforeEach(() => truncate(db()))

describe('badge-based search (F-048)', () => {
  it('filters by badge kind and by template, counting the filtered set', async () => {
    const org = await seedProfile('org-one', 'ORG')
    const award = await addTemplate(org, 'AWARD', 'WINNER')
    const membership = await addTemplate(org, 'MEMBERSHIP', 'CORE')

    const alpha = await seedProfile('alpha', 'USER', { displayName: 'ALPHA ONE' })
    const beta = await seedProfile('beta', 'USER', { displayName: 'ALPHA TWO' })
    const gamma = await seedProfile('gamma', 'USER', { displayName: 'ALPHA THREE' })

    await issue(award, { recipientProfileId: alpha.id })
    await issue(membership, { recipientProfileId: beta.id })
    // Pending is not on a sheet; revoked stops counting. Neither may match.
    await issue(award, { recipientWallet: STRANGER_WALLET }, 'PENDING')
    const revoked = await issue(membership, { recipientProfileId: gamma.id })
    await revokeBadge(db(), revoked.id, T0)

    const byKind = await searchProfiles(db(), 'alpha', { badgeKind: 'AWARD' })
    expect(byKind.hits.map((hit) => hit.handle)).toEqual(['alpha'])
    expect(byKind.total).toBe(1)

    const byTemplate = await searchProfiles(db(), 'alpha', { badgeTemplateId: membership.id })
    expect(byTemplate.hits.map((hit) => hit.handle)).toEqual(['beta'])
    expect(byTemplate.total).toBe(1)

    expect(await searchProfiles(db(), 'alpha', { badgeKind: 'ATTENDANCE' })).toEqual({
      hits: [],
      total: 0,
    })
  })

  it('validates the filter and labels it through the API', async () => {
    const org = await seedProfile('org-one', 'ORG')
    const award = await addTemplate(org, 'AWARD', 'WINNER')
    const holder = await seedProfile('holder', 'USER', { displayName: 'ALPHA HOLDER' })
    await issue(award, { recipientProfileId: holder.id })

    const bad = await handleSearchProfiles(
      db(),
      new Request('https://giftro.fun/api/search?q=alpha&badgeKind=TROPHY'),
    )
    const badBody = await expectStatus<ApiErrorBody>(bad, 422)
    expect(badBody.error.fields).toEqual([{ field: 'badgeKind', reason: 'NOT_ALLOWED' }])

    const ok = await handleSearchProfiles(
      db(),
      new Request(`https://giftro.fun/api/search?q=alpha&badge=${award.id}`),
    )
    const body = await expectStatus<{
      total: number
      filters?: { badge: { id: string; name: string; issuerHandle: string } }
    }>(ok, 200)

    expect(body.total).toBe(1)
    expect(body.filters?.badge).toMatchObject({
      id: award.id,
      name: 'WINNER',
      issuerHandle: 'org-one',
    })
  })
})

describe('availability filter (F-052)', () => {
  it('narrows to one availability and leaves the rest out', async () => {
    await seedProfile('hiring', 'USER', { displayName: 'ALPHA HIRING', availability: 'HIRING' })
    await seedProfile('open', 'USER', {
      displayName: 'ALPHA OPEN',
      availability: 'OPEN_TO_WORK',
    })
    await seedProfile('quiet', 'USER', { displayName: 'ALPHA QUIET' })

    const filtered = await searchProfiles(db(), 'alpha', { availability: 'HIRING' })
    expect(filtered.hits.map((hit) => hit.handle)).toEqual(['hiring'])
    expect(filtered.total).toBe(1)

    // No filter still sees everybody: the filter narrows, it does not hide.
    expect((await searchProfiles(db(), 'alpha', {})).total).toBe(3)
  })

  it('rejects a value that is not in the closed set', async () => {
    const response = await handleSearchProfiles(
      db(),
      new Request('https://giftro.fun/api/search?q=alpha&availability=SLEEPY'),
    )
    const body = await expectStatus<ApiErrorBody>(response, 422)
    expect(body.error.fields).toEqual([{ field: 'availability', reason: 'NOT_ALLOWED' }])
  })
})
