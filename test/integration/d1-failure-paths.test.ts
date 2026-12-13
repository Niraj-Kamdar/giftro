/**
 * What the API does when D1 refuses a write.
 *
 * The interesting half is not the status code, it is the second assertion in
 * every test: a quest create is an INSERT and a `profile.rev` bump in one
 * `batch()`, so a failure in either statement must leave neither behind. D1
 * runs a batch as one transaction, and these tests are what keeps some future
 * refactor from splitting the pair into two awaits.
 *
 * Failures are injected with triggers rather than a mocked D1, so the whole
 * path is real: real SQL, real transaction, real error.
 */

import { env } from 'cloudflare:workers'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleCreateProfile, handleGetProfile } from '../../src/lib/api/profile'
import {
  handleCreateQuest,
  handleDeleteQuest,
  handleListQuests,
  handlePatchQuest,
} from '../../src/lib/api/quest'
import type { Profile } from '../../src/lib/db/profile'
import type { Quest } from '../../src/lib/db/quest'
import { del, expectStatus, patch, post, truncate, type ApiErrorBody } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

let session: Awaited<ReturnType<typeof createSessionFixture>>
let headers: HeadersInit

beforeAll(async () => {
  session = createSessionFixture()
  headers = authHeaders(await session.walletToken(WALLET))
})

const TRIGGERS = [
  'fail_quest_insert',
  'fail_quest_update',
  'fail_quest_delete',
  'fail_profile_rev',
] as const

async function raiseOn(name: (typeof TRIGGERS)[number], sql: string) {
  await db().prepare(`CREATE TRIGGER ${name} ${sql}`).run()
}

beforeEach(async () => {
  await truncate(db())
  const created = await handleCreateProfile(
    db(),
    post({ handle: 'niraj', kind: 'USER', displayName: 'NIRAJ', joinedOn: '2021-03-01' }, headers),
    session.config,
  )
  expect(created.status).toBe(201)
})

afterEach(async () => {
  for (const name of TRIGGERS) {
    await db().prepare(`DROP TRIGGER IF EXISTS ${name}`).run()
  }
})

const rev = async () =>
  (await expectStatus<Profile>(await handleGetProfile(db(), 'niraj'), 200)).rev

const quests = async () => expectStatus<Quest[]>(await handleListQuests(db(), 'niraj'), 200)

const addQuest = () =>
  handleCreateQuest(
    db(),
    'niraj',
    post({ type: 'PROJECT', status: 'SHIPPED', title: 'GIFTRO' }, headers),
    session.config,
  )

/** The envelope contract for a 500: one shape, no internals. */
async function expectServerError(response: Response) {
  expect(response.status).toBe(500)
  expect(response.headers.get('content-type')).toContain('application/json')

  const body = (await response.json()) as ApiErrorBody
  expect(Object.keys(body)).toEqual(['error'])
  expect(body.error.code).toBe('INTERNAL')
  expect(body.error.message).toBe('Something went wrong on our end. Try again.')
  expect(body.error).not.toHaveProperty('fields')
  // The trigger's message is an internal detail; it must not be echoed.
  expect(body.error.message).not.toMatch(/SQLITE|D1_ERROR|forced/)
}

describe('a failed quest write', () => {
  it('creating a quest: 500, and neither the quest nor the rev bump lands', async () => {
    await raiseOn('fail_quest_insert', "BEFORE INSERT ON quest BEGIN SELECT RAISE(ABORT, 'forced'); END")

    await expectServerError(await addQuest())

    expect(await quests()).toEqual([])
    expect(await rev()).toBe(1)
  })

  it('bumping the profile: 500, and the quest insert is rolled back with it', async () => {
    // The INSERT succeeds first; only the second statement of the batch fails.
    // If the pair were ever split, this test is where the orphan quest appears.
    await raiseOn(
      'fail_profile_rev',
      "BEFORE UPDATE ON profile BEGIN SELECT RAISE(ABORT, 'forced'); END",
    )

    await expectServerError(await addQuest())

    expect(await quests()).toEqual([])
    expect(await rev()).toBe(1)
  })

  it('updating a quest: 500, and the row and the rev are both unchanged', async () => {
    const quest = await expectStatus<Quest>(await addQuest(), 201)

    await raiseOn(
      'fail_profile_rev',
      "BEFORE UPDATE ON profile BEGIN SELECT RAISE(ABORT, 'forced'); END",
    )

    await expectServerError(
      await handlePatchQuest(
        db(),
        quest.id,
        patch({ title: 'RENAMED' }, headers),
        session.config,
      ),
    )

    const [stored] = await quests()
    expect(stored.title).toBe('GIFTRO')
    expect(await rev()).toBe(2)
  })

  it('deleting a quest: 500, and the quest survives the failed batch', async () => {
    const quest = await expectStatus<Quest>(await addQuest(), 201)

    await raiseOn(
      'fail_quest_delete',
      "BEFORE DELETE ON quest BEGIN SELECT RAISE(ABORT, 'forced'); END",
    )

    await expectServerError(await handleDeleteQuest(db(), quest.id, del(headers), session.config))

    expect((await quests()).map((entry) => entry.id)).toEqual([quest.id])
    expect(await rev()).toBe(2)
  })
})
