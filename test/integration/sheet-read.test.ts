// The batched sheet read against real D1: one batch must return exactly what
// the two sequential reads returned, including the publication filters.

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  findProfileByHandle,
  findProfileWithQuestsByHandle,
  insertProfile,
} from '../../src/lib/db/profile'
import {
  insertQuest,
  listPublicQuestsByProfileId,
  listQuestsByProfileId,
} from '../../src/lib/db/quest'
import { truncate } from '../helpers/api'

const db = () => env.DB

beforeEach(async () => {
  await truncate(db())
})

async function seed(): Promise<string> {
  const created = await insertProfile(
    db(),
    {
      handle: 'niraj',
      kind: 'USER',
      displayName: 'NIRAJ KAMDAR',
      joinedOn: '2021-03-01',
    },
    null,
  )
  if (!created.ok) throw new Error('seed: profile insert failed')

  const id = created.profile.id
  await insertQuest(db(), id, { type: 'PROJECT', status: 'SHIPPED', title: 'PUBLIC', pinned: true })
  await insertQuest(db(), id, { type: 'CONTENT', status: 'SHIPPED', title: 'DRAFT', draft: true })
  await insertQuest(db(), id, {
    type: 'PROJECT',
    status: 'IN_PROGRESS',
    title: 'SCHEDULED',
    publishAt: '2999-01-01T00:00:00.000Z',
  })
  return id
}

describe('findProfileWithQuestsByHandle', () => {
  it('returns the same profile and quests as the two separate reads', async () => {
    const id = await seed()
    const [expectedProfile, expectedQuests] = await Promise.all([
      findProfileByHandle(db(), 'niraj'),
      listQuestsByProfileId(db(), id),
    ])

    const sheet = await findProfileWithQuestsByHandle(db(), 'niraj')

    expect(sheet?.profile).toEqual(expectedProfile)
    expect(sheet?.quests).toEqual(expectedQuests)
    expect(sheet?.quests.map((quest) => quest.title)).toEqual([
      'PUBLIC',
      'DRAFT',
      'SCHEDULED',
    ])
  })

  it('publicOnly matches the public quest listing', async () => {
    const id = await seed()
    const expected = await listPublicQuestsByProfileId(db(), id)

    const sheet = await findProfileWithQuestsByHandle(db(), 'niraj', { publicOnly: true })

    expect(sheet?.quests).toEqual(expected)
    expect(sheet?.quests.map((quest) => quest.title)).toEqual(['PUBLIC'])
  })

  it('is null for an unknown handle', async () => {
    await seed()
    expect(await findProfileWithQuestsByHandle(db(), 'nobody')).toBeNull()
  })
})
