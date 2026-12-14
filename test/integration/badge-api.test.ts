// Badge issuance end to end against real D1: the ownership gate, the unique
// indexes that stop double issuance, the claim flow, and what the public sheet
// reads. Every handler is called directly, exactly like the other API suites.

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleCreateProfile, handleGetProfile } from '../../src/lib/api/profile'
import {
  handleBatchIssueBadges,
  handleClaimBadge,
  handleClaimBadgeByCode,
  handleCreateBadgeTemplate,
  handleGetBadge,
  handleGetOrgAccess,
  handleInviteOrgMember,
  handleIssueBadge,
  handleListBadgeAudit,
  handleListBadgeTemplates,
  handleListIssuedBadges,
  handleListOrgMembers,
  handleListOrgsForAdmin,
  handleListPendingBadges,
  handleRemoveOrgMember,
  handleRevokeBadge,
  handleSetOrgVerified,
  type BatchFailure,
} from '../../src/lib/api/badge'
import {
  findBadgeById,
  listBadgeAudit,
  listBadgesByProfileId,
  type Badge,
  type BadgeTemplate,
  type IssuedBadge,
  type OrgMember,
  type PublicBadge,
} from '../../src/lib/db/badge'
import type { Profile } from '../../src/lib/db/profile'
import {
  del,
  expectStatus,
  post,
  truncate,
  type ApiErrorBody,
} from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const ORG_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const NIRAJ_WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const MEMBER_WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'
const VIEWER_WALLET = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T'
const STRANGER_WALLET = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'
const OTHER_ORG_WALLET = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'

let session: ReturnType<typeof createSessionFixture>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const createProfile = async (
  handle: string,
  kind: 'USER' | 'ORG',
  wallet: string,
): Promise<Profile> => {
  const response = await handleCreateProfile(
    db(),
    post(
      { handle, kind, displayName: handle.toUpperCase(), joinedOn: '2026-01-01' },
      await headersFor(wallet),
    ),
    session.config,
  )
  return expectStatus<Profile>(response, 201)
}

const rev = async (handle: string): Promise<number> =>
  (await expectStatus<Profile>(await handleGetProfile(db(), handle), 200)).rev

const createTemplate = async (
  body: unknown = { kind: 'MEMBERSHIP', name: 'CORE CONTRIBUTOR' },
  handle = 'superteam-th',
  wallet = ORG_WALLET,
): Promise<Response> =>
  handleCreateBadgeTemplate(db(), handle, post(body, await headersFor(wallet)), session.config)

const addTemplate = async (): Promise<BadgeTemplate> =>
  expectStatus<BadgeTemplate>(await createTemplate(), 201)

const issue = async (
  body: unknown,
  handle = 'superteam-th',
  wallet = ORG_WALLET,
): Promise<Response> =>
  handleIssueBadge(db(), handle, post(body, await headersFor(wallet)), session.config)

const claimById = async (id: string, wallet: string): Promise<Response> =>
  handleClaimBadge(db(), id, post({}, await headersFor(wallet)), session.config)

beforeEach(async () => {
  await truncate(db())
  await createProfile('superteam-th', 'ORG', ORG_WALLET)
  await createProfile('niraj', 'USER', NIRAJ_WALLET)
})

describe('POST /api/org/:handle/badges/templates', () => {
  it('creates a template for the owner', async () => {
    const template = await expectStatus<BadgeTemplate>(await createTemplate(), 201)

    expect(template).toMatchObject({
      kind: 'MEMBERSHIP',
      name: 'CORE CONTRIBUTOR',
      description: null,
      issuedCount: 0,
    })
  })

  it('refuses a wallet that does not own the org', async () => {
    const response = await createTemplate(undefined, 'superteam-th', NIRAJ_WALLET)
    const body = await expectStatus<ApiErrorBody>(response, 403)
    expect(body.error.code).toBe('FORBIDDEN')
  })

  it('refuses an anonymous caller', async () => {
    const response = await handleCreateBadgeTemplate(
      db(),
      'superteam-th',
      post({ kind: 'AWARD', name: 'X' }),
      session.config,
    )
    const body = await expectStatus<ApiErrorBody>(response, 401)
    expect(body.error.code).toBe('UNAUTHORIZED')
  })

  it('refuses a duplicate name at the same org', async () => {
    await addTemplate()
    const body = await expectStatus<ApiErrorBody>(await createTemplate(), 409)
    expect(body.error.code).toBe('ALREADY_EXISTS')
  })

  it('allows the same name at a different org', async () => {
    await createProfile('other-org', 'ORG', OTHER_ORG_WALLET)
    await addTemplate()
    expect((await createTemplate(undefined, 'other-org', OTHER_ORG_WALLET)).status).toBe(201)
  })

  it('lists templates for the owner', async () => {
    await addTemplate()
    const response = await handleListBadgeTemplates(
      db(),
      'superteam-th',
      post({}, await headersFor(ORG_WALLET)),
      session.config,
    )
    const body = await expectStatus<{ templates: BadgeTemplate[] }>(response, 200)
    expect(body.templates).toHaveLength(1)
  })
})

describe('GET /api/org/:handle/access (F-095)', () => {
  it('tells the console which cluster its mint buttons act on', async () => {
    // The console reads this from the access payload it already fetches, so
    // the devnet warning does not need a second request.
    const response = await handleGetOrgAccess(
      db(),
      'superteam-th',
      post({}, await headersFor(ORG_WALLET)),
      session.config,
      'devnet',
    )
    expect((await expectStatus<{ cluster: string | null }>(response, 200)).cluster).toBe('devnet')

    const off = await handleGetOrgAccess(
      db(),
      'superteam-th',
      post({}, await headersFor(ORG_WALLET)),
      session.config,
    )
    expect((await expectStatus<{ cluster: string | null }>(off, 200)).cluster).toBeNull()
  })
})

describe('POST /api/org/:handle/badges', () => {
  it('issues to a handle, puts it on the sheet and bumps rev', async () => {
    const template = await addTemplate()
    expect(await rev('niraj')).toBe(1)

    const badge = await expectStatus<Badge>(
      await issue({ templateId: template.id, recipient: 'niraj' }),
      201,
    )

    expect(badge).toMatchObject({ status: 'CLAIMED', recipientWallet: NIRAJ_WALLET })
    expect(badge.recipientProfileId).toBe((await profileId('niraj')))
    expect(await rev('niraj')).toBe(2)

    const sheet = await listBadgesByProfileId(db(), badge.recipientProfileId!)
    expect(sheet).toHaveLength(1)
    expect(sheet[0]).toMatchObject({ kind: 'MEMBERSHIP', issuerHandle: 'superteam-th' })
  })

  it('issues to a wallet that already owns a profile', async () => {
    const template = await addTemplate()
    const badge = await expectStatus<Badge>(
      await issue({ templateId: template.id, recipient: NIRAJ_WALLET }),
      201,
    )
    expect(badge.status).toBe('CLAIMED')
    expect(await rev('niraj')).toBe(2)
  })

  it('leaves a bare-wallet issue pending with a claim code', async () => {
    const template = await addTemplate()
    const badge = await expectStatus<Badge>(
      await issue({ templateId: template.id, recipient: STRANGER_WALLET }),
      201,
    )

    expect(badge.status).toBe('PENDING')
    expect(badge.recipientProfileId).toBeNull()
    expect(badge.claimCode).toMatch(/^[A-HJ-NP-Z2-9]{10}$/)
    // Nothing landed on anybody's sheet.
    expect(await rev('niraj')).toBe(1)
  })

  it('refuses a duplicate issuance and does not bump rev twice', async () => {
    const template = await addTemplate()
    await expectStatus<Badge>(await issue({ templateId: template.id, recipient: 'niraj' }), 201)

    const body = await expectStatus<ApiErrorBody>(
      await issue({ templateId: template.id, recipient: 'niraj' }),
      409,
    )
    expect(body.error.code).toBe('ALREADY_ISSUED')
    expect(await rev('niraj')).toBe(2)
  })

  it('refuses a duplicate reached through the wallet address', async () => {
    const template = await addTemplate()
    await expectStatus<Badge>(await issue({ templateId: template.id, recipient: 'niraj' }), 201)

    const body = await expectStatus<ApiErrorBody>(
      await issue({ templateId: template.id, recipient: NIRAJ_WALLET }),
      409,
    )
    expect(body.error.code).toBe('ALREADY_ISSUED')
  })

  it('refuses a non-owner and an anonymous caller', async () => {
    const template = await addTemplate()

    const forbidden = await issue({ templateId: template.id, recipient: 'niraj' }, 'superteam-th', NIRAJ_WALLET)
    expect((await expectStatus<ApiErrorBody>(forbidden, 403)).error.code).toBe('FORBIDDEN')

    const anonymous = await handleIssueBadge(
      db(),
      'superteam-th',
      post({ templateId: template.id, recipient: 'niraj' }),
      session.config,
    )
    expect((await expectStatus<ApiErrorBody>(anonymous, 401)).error.code).toBe('UNAUTHORIZED')
  })

  it("refuses another org's template", async () => {
    await createProfile('other-org', 'ORG', OTHER_ORG_WALLET)
    const theirs = expectStatus<BadgeTemplate>(
      await createTemplate(undefined, 'other-org', OTHER_ORG_WALLET),
      201,
    )

    const response = await issue({ templateId: (await theirs).id, recipient: 'niraj' })
    expect(response.status).toBe(404)
  })

  it('reports an unknown recipient and refuses self-issuance', async () => {
    const template = await addTemplate()

    const missing = await expectStatus<ApiErrorBody>(
      await issue({ templateId: template.id, recipient: 'ghost' }),
      422,
    )
    expect(missing.error.fields).toEqual([{ field: 'recipient', reason: 'NOT_FOUND' }])

    const self = await expectStatus<ApiErrorBody>(
      await issue({ templateId: template.id, recipient: 'superteam-th' }),
      422,
    )
    expect(self.error.fields).toEqual([{ field: 'recipient', reason: 'SELF' }])
  })

  it('lists what the org issued', async () => {
    const template = await addTemplate()
    const badge = await expectStatus<Badge>(
      await issue({ templateId: template.id, recipient: 'niraj' }),
      201,
    )

    const response = await handleListIssuedBadges(
      db(),
      'superteam-th',
      post({}, await headersFor(ORG_WALLET)),
      session.config,
    )
    const body = await expectStatus<{ badges: IssuedBadge[] }>(response, 200)
    expect(body.badges.map((row) => row.id)).toEqual([badge.id])
    expect(body.badges[0]).toMatchObject({ templateName: 'CORE CONTRIBUTOR', recipientHandle: 'niraj' })
  })

  it('writes an audit entry', async () => {
    const template = await addTemplate()
    await issue({ templateId: template.id, recipient: 'niraj' })

    const entries = await listBadgeAudit(db(), (await profileId('superteam-th')))
    expect(entries.map((entry) => entry.action)).toContain('BADGE_ISSUED')
  })
})

async function profileId(handle: string): Promise<string> {
  return (await expectStatus<Profile>(await handleGetProfile(db(), handle), 200)).id
}

describe('POST /api/org/:handle/badges/batch', () => {
  const batch = async (body: unknown, wallet = ORG_WALLET): Promise<Response> =>
    handleBatchIssueBadges(
      db(),
      'superteam-th',
      post(body, await headersFor(wallet)),
      session.config,
    )

  it('issues the valid rows and reports the rest by line', async () => {
    const template = await addTemplate()

    const result = await expectStatus<{ issued: Badge[]; failed: BatchFailure[] }>(
      await batch({
        templateId: template.id,
        csv: `niraj,core\nnot a handle!\n${STRANGER_WALLET}`,
      }),
      200,
    )

    expect(result.issued).toHaveLength(2)
    expect(result.failed).toHaveLength(1)
    expect(result.failed[0]).toMatchObject({ line: 2, code: 'CHARSET' })
    expect(await rev('niraj')).toBe(2)
  })

  it('reports a row that is already issued without failing the others', async () => {
    const template = await addTemplate()
    await issue({ templateId: template.id, recipient: 'niraj' })

    const result = await expectStatus<{ issued: Badge[]; failed: BatchFailure[] }>(
      await batch({ templateId: template.id, csv: `niraj\n${STRANGER_WALLET}` }),
      200,
    )

    expect(result.issued).toHaveLength(1)
    expect(result.failed[0]).toMatchObject({ line: 1, code: 'ALREADY_ISSUED' })
  })

  it('refuses a block where nothing parsed', async () => {
    const template = await addTemplate()
    expect((await batch({ templateId: template.id, csv: 'not a handle!' })).status).toBe(422)
  })

  it('refuses a non-owner', async () => {
    const template = await addTemplate()
    expect(
      (await batch({ templateId: template.id, csv: 'niraj' }, NIRAJ_WALLET)).status,
    ).toBe(403)
  })
})

describe('claiming', () => {
  const issueToWallet = async (wallet: string): Promise<Badge> => {
    const template = await addTemplate()
    return expectStatus<Badge>(
      await issue({ templateId: template.id, recipient: wallet }),
      201,
    )
  }

  it('lets the right wallet claim and bumps the sheet rev', async () => {
    const badge = await issueToWallet(STRANGER_WALLET)
    await createProfile('stranger', 'USER', STRANGER_WALLET)

    const claimed = await expectStatus<Badge>(await claimById(badge.id, STRANGER_WALLET), 200)
    expect(claimed.status).toBe('CLAIMED')
    expect(claimed.recipientProfileId).toBe(await profileId('stranger'))
    expect(await rev('stranger')).toBe(2)

    const sheet = await listBadgesByProfileId(db(), claimed.recipientProfileId!)
    expect(sheet.map((row) => row.id)).toEqual([badge.id])
  })

  it('refuses the wrong wallet', async () => {
    const badge = await issueToWallet(STRANGER_WALLET)
    const body = await expectStatus<ApiErrorBody>(await claimById(badge.id, NIRAJ_WALLET), 403)
    expect(body.error.code).toBe('FORBIDDEN')
  })

  it('refuses an anonymous caller', async () => {
    const badge = await issueToWallet(STRANGER_WALLET)
    const response = await handleClaimBadge(db(), badge.id, post({}), session.config)
    expect((await expectStatus<ApiErrorBody>(response, 401)).error.code).toBe('UNAUTHORIZED')
  })

  it('refuses a second claim', async () => {
    const badge = await issueToWallet(STRANGER_WALLET)
    await createProfile('stranger', 'USER', STRANGER_WALLET)
    await expectStatus<Badge>(await claimById(badge.id, STRANGER_WALLET), 200)

    const body = await expectStatus<ApiErrorBody>(await claimById(badge.id, STRANGER_WALLET), 409)
    expect(body.error.code).toBe('NOT_CLAIMABLE')
  })

  it('refuses a claim by a wallet with no profile to land on', async () => {
    const badge = await issueToWallet(STRANGER_WALLET)
    const body = await expectStatus<ApiErrorBody>(await claimById(badge.id, STRANGER_WALLET), 409)
    expect(body.error.code).toBe('NOT_CLAIMABLE')
  })

  it('claims by code', async () => {
    const badge = await issueToWallet(VIEWER_WALLET)
    await createProfile('viewer', 'USER', VIEWER_WALLET)

    const claimed = await expectStatus<Badge>(
      await handleClaimBadgeByCode(
        db(),
        post({ code: badge.claimCode!.toLowerCase() }, await headersFor(VIEWER_WALLET)),
        session.config,
      ),
      200,
    )
    expect(claimed.status).toBe('CLAIMED')
  })

  it('lists pending badges for the wallet they were issued to', async () => {
    const badge = await issueToWallet(STRANGER_WALLET)

    const mine = await expectStatus<{ badges: IssuedBadge[] }>(
      await handleListPendingBadges(db(), post({}, await headersFor(STRANGER_WALLET)), session.config),
      200,
    )
    expect(mine.badges.map((row) => row.id)).toEqual([badge.id])

    const theirs = await expectStatus<{ badges: IssuedBadge[] }>(
      await handleListPendingBadges(db(), post({}, await headersFor(NIRAJ_WALLET)), session.config),
      200,
    )
    expect(theirs.badges).toEqual([])
  })
})

describe('public display', () => {
  it('shows only claimed badges on the sheet', async () => {
    const template = await addTemplate()
    await issue({ templateId: template.id, recipient: 'niraj' })
    await issue({ templateId: template.id, recipient: STRANGER_WALLET })

    const sheet = await listBadgesByProfileId(db(), await profileId('niraj'))
    expect(sheet).toHaveLength(1)
  })

  it('serves a badge by id without the claim code', async () => {
    const template = await addTemplate()
    const badge = await expectStatus<Badge>(
      await issue({ templateId: template.id, recipient: STRANGER_WALLET }),
      201,
    )

    const publicBadge = await expectStatus<PublicBadge>(await handleGetBadge(db(), badge.id), 200)
    expect(publicBadge).toMatchObject({
      kind: 'MEMBERSHIP',
      name: 'CORE CONTRIBUTOR',
      issuerHandle: 'superteam-th',
      status: 'PENDING',
    })
    expect(publicBadge).not.toHaveProperty('claimCode')
  })

  it('404s an unknown badge', async () => {
    expect((await handleGetBadge(db(), 'missing')).status).toBe(404)
  })

  it('drops a revoked badge from the sheet and bumps rev', async () => {
    const template = await addTemplate()
    const badge = await expectStatus<Badge>(
      await issue({ templateId: template.id, recipient: 'niraj' }),
      201,
    )
    expect(await rev('niraj')).toBe(2)

    const response = await handleRevokeBadge(
      db(),
      badge.id,
      del(await headersFor(ORG_WALLET)),
      session.config,
    )
    expect(response.status).toBe(204)

    expect(await listBadgesByProfileId(db(), (await profileId('niraj')))).toEqual([])
    expect(await rev('niraj')).toBe(3)
    expect((await findBadgeById(db(), badge.id))?.status).toBe('REVOKED')
  })

  it('refuses a revoke from a wallet that cannot issue', async () => {
    const template = await addTemplate()
    const badge = await expectStatus<Badge>(
      await issue({ templateId: template.id, recipient: 'niraj' }),
      201,
    )

    const response = await handleRevokeBadge(
      db(),
      badge.id,
      del(await headersFor(NIRAJ_WALLET)),
      session.config,
    )
    expect(response.status).toBe(403)
  })

  it('marks an issuer verified and re-renders its badges', async () => {
    const template = await addTemplate()
    await issue({ templateId: template.id, recipient: 'niraj' })

    const response = await handleSetOrgVerified(
      db(),
      await profileId('superteam-th'),
      post({ verified: true }),
    )
    expect(await expectStatus<{ verified: boolean }>(response, 200)).toMatchObject({
      verified: true,
    })

    const sheet = await listBadgesByProfileId(db(), await profileId('niraj'))
    expect(sheet[0].issuerVerified).toBe(true)
    // The mark renders on the badge, so the recipient's cache key moved.
    expect(await rev('niraj')).toBe(3)
  })

  it('lists orgs for the admin surface', async () => {
    const response = await handleListOrgsForAdmin(db())
    const body = await expectStatus<{ orgs: { handle: string; verified: boolean }[] }>(
      response,
      200,
    )
    expect(body.orgs.map((org) => org.handle)).toContain('superteam-th')
  })
})

describe('org members', () => {
  const invite = async (wallet: string, role: 'ISSUER' | 'VIEWER', from = ORG_WALLET) =>
    handleInviteOrgMember(
      db(),
      'superteam-th',
      post({ wallet, role }, await headersFor(from)),
      session.config,
    )

  it('lets the owner invite an issuer who can then issue', async () => {
    const template = await addTemplate()
    await expectStatus<OrgMember>(await invite(MEMBER_WALLET, 'ISSUER'), 201)

    const badge = await expectStatus<Badge>(
      await issue({ templateId: template.id, recipient: 'niraj' }, 'superteam-th', MEMBER_WALLET),
      201,
    )
    expect(badge.status).toBe('CLAIMED')
  })

  it('lets a viewer read but not issue', async () => {
    const template = await addTemplate()
    await expectStatus<OrgMember>(await invite(VIEWER_WALLET, 'VIEWER'), 201)

    const list = await handleListBadgeTemplates(
      db(),
      'superteam-th',
      post({}, await headersFor(VIEWER_WALLET)),
      session.config,
    )
    expect(list.status).toBe(200)

    const forbidden = await issue(
      { templateId: template.id, recipient: 'niraj' },
      'superteam-th',
      VIEWER_WALLET,
    )
    expect(forbidden.status).toBe(403)
  })

  it('refuses an invite from a non-owner member', async () => {
    await expectStatus<OrgMember>(await invite(MEMBER_WALLET, 'ISSUER'), 201)
    expect((await invite(VIEWER_WALLET, 'VIEWER', MEMBER_WALLET)).status).toBe(403)
  })

  it('removes a member, who then loses access', async () => {
    const template = await addTemplate()
    await expectStatus<OrgMember>(await invite(MEMBER_WALLET, 'ISSUER'), 201)

    const response = await handleRemoveOrgMember(
      db(),
      'superteam-th',
      MEMBER_WALLET,
      del(await headersFor(ORG_WALLET)),
      session.config,
    )
    expect(response.status).toBe(204)

    expect(
      (
        await issue(
          { templateId: template.id, recipient: 'niraj' },
          'superteam-th',
          MEMBER_WALLET,
        )
      ).status,
    ).toBe(403)
  })

  it('lists the owner alongside invited members', async () => {
    await expectStatus<OrgMember>(await invite(MEMBER_WALLET, 'ISSUER'), 201)

    const response = await handleListOrgMembers(
      db(),
      'superteam-th',
      post({}, await headersFor(MEMBER_WALLET)),
      session.config,
    )
    const body = await expectStatus<{ ownerId: string | null; members: OrgMember[] }>(response, 200)
    expect(body.ownerId).toBe(ORG_WALLET)
    expect(body.members.map((member) => member.wallet)).toEqual([MEMBER_WALLET])
  })

  it('records template, member and issuance events in the audit log', async () => {
    const template = await addTemplate()
    await invite(MEMBER_WALLET, 'ISSUER')
    await issue({ templateId: template.id, recipient: 'niraj' })

    const response = await handleListBadgeAudit(
      db(),
      'superteam-th',
      post({}, await headersFor(ORG_WALLET)),
      session.config,
    )
    const body = await expectStatus<{ entries: { action: string }[] }>(response, 200)
    expect(body.entries.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(['TEMPLATE_CREATED', 'ORG_MEMBER_ADDED', 'BADGE_ISSUED']),
    )
  })
})
