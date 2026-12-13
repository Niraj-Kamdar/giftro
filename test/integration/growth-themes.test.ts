/**
 * F-107 against real D1: the purchase record is honest (PENDING_PAYMENT only),
 * and the schema trigger -- not the picker -- is what refuses an unowned
 * premium theme in profile.appearance.
 */

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { insertProfile, type Profile } from '../../src/lib/db/profile'
import { handlePatchProfile } from '../../src/lib/api/profile'
import { handleListThemes, handlePurchaseTheme } from '../../src/lib/growth/handlers'
import { listThemeOwnership } from '../../src/lib/growth/themes'
import { authHeaders, createSessionFixture } from '../helpers/session'
import { expectStatus, patch, truncate, type ApiErrorBody } from '../helpers/api'

const db = () => env.DB
const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

let session: ReturnType<typeof createSessionFixture>

beforeAll(() => {
  session = createSessionFixture()
})

const headers = async () => authHeaders(await session.walletToken(WALLET))

const seed = async (): Promise<Profile> => {
  const result = await insertProfile(
    db(),
    { handle: 'niraj', kind: 'USER', displayName: 'NIRAJ', joinedOn: '2026-01-01' },
    WALLET,
  )
  if (!result.ok) throw new Error('seed failed')
  return result.profile
}

const purchase = async (themeId: string) =>
  handlePurchaseTheme(
    db(),
    themeId,
    new Request(`https://giftro.fun/api/themes/${themeId}/purchase`, {
      method: 'POST',
      headers: await headers(),
    }),
    session.config,
  )

const saveTheme = (profileId: string, theme: string) =>
  db()
    .prepare('UPDATE profile SET appearance = ? WHERE id = ?')
    .bind(JSON.stringify({ theme }), profileId)
    .run()

beforeEach(() => truncate(db()))

describe('F-107 premium themes', () => {
  it('lists every theme, with premium ones locked until owned', async () => {
    await seed()
    const body = await expectStatus<{ themes: { id: string; status: string; premium: boolean }[] }>(
      await handleListThemes(
        db(),
        new Request('https://giftro.fun/api/themes', { headers: await headers() }),
        session.config,
      ),
      200,
    )

    expect(body.themes.map((theme) => theme.id).sort()).toEqual([
      'ember',
      'mono',
      'solar',
      'terminal',
      'violet',
    ])
    for (const theme of body.themes) {
      expect(theme.status).toBe(theme.premium ? 'LOCKED' : 'FREE')
    }
  })

  it('creates a PENDING_PAYMENT record and never owns it for free', async () => {
    const profile = await seed()

    const created = await expectStatus<{ themeId: string; status: string; priceCents: number }>(
      await purchase('solar'),
      201,
    )
    expect(created).toEqual({ themeId: 'solar', status: 'PENDING_PAYMENT', priceCents: 300 })

    // Idempotent: a second ask is the same row, still pending.
    const again = await expectStatus<{ status: string }>(await purchase('solar'), 201)
    expect(again.status).toBe('PENDING_PAYMENT')
    expect(await listThemeOwnership(db(), profile.id)).toHaveLength(1)
  })

  it('refuses a free or unknown theme as a purchase', async () => {
    await seed()
    for (const id of ['terminal', 'does-not-exist']) {
      const body = await expectStatus<ApiErrorBody>(await purchase(id), 422)
      expect(body.error.fields).toEqual([{ field: 'theme', reason: 'NOT_ALLOWED' }])
    }
  })

  it('refuses to save a premium theme without an OWNED row, and allows free ones', async () => {
    const profile = await seed()

    await expect(saveTheme(profile.id, 'solar')).rejects.toThrow(/THEME_NOT_OWNED/)
    await expect(saveTheme(profile.id, 'mono')).rejects.toThrow(/THEME_NOT_OWNED/)
    await saveTheme(profile.id, 'violet')

    // A PENDING record is not ownership.
    await db()
      .prepare(
        `INSERT INTO theme_ownership (profile_id, theme_id, status, price_cents, created_at, updated_at)
         VALUES (?, 'solar', 'PENDING_PAYMENT', 300, 'x', 'x')`,
      )
      .bind(profile.id)
      .run()
    await expect(saveTheme(profile.id, 'solar')).rejects.toThrow(/THEME_NOT_OWNED/)

    await db()
      .prepare(
        `UPDATE theme_ownership SET status = 'OWNED', paid_at = 'x'
          WHERE profile_id = ? AND theme_id = 'solar'`,
      )
      .bind(profile.id)
      .run()
    await saveTheme(profile.id, 'solar')

    const stored = await db()
      .prepare('SELECT appearance FROM profile WHERE id = ?')
      .bind(profile.id)
      .first<{ appearance: string }>()
    expect(JSON.parse(stored!.appearance).theme).toBe('solar')
  })

  it('answers a crafted premium-theme PATCH with 422, not a 500', async () => {
    const profile = await seed()

    const body = await expectStatus<ApiErrorBody>(
      await handlePatchProfile(
        db(),
        profile.handle,
        patch({ appearance: { theme: 'solar' } }, await headers()),
        session.config,
      ),
      422,
    )
    expect(body.error.fields).toEqual([{ field: 'appearance.theme', reason: 'THEME_NOT_OWNED' }])

    const stored = await db()
      .prepare('SELECT appearance FROM profile WHERE id = ?')
      .bind(profile.id)
      .first<{ appearance: string | null }>()
    expect(stored?.appearance).toBeNull()
  })

  it('cascades the ownership record with the profile', async () => {
    const profile = await seed()
    await db()
      .prepare(
        `INSERT INTO theme_ownership (profile_id, theme_id, status, price_cents, created_at, updated_at)
         VALUES (?, 'mono', 'PENDING_PAYMENT', 300, 'x', 'x')`,
      )
      .bind(profile.id)
      .run()

    await db().prepare('DELETE FROM profile WHERE id = ?').bind(profile.id).run()
    const row = await db()
      .prepare('SELECT COUNT(*) AS n FROM theme_ownership')
      .first<{ n: number }>()
    expect(row?.n).toBe(0)
  })
})
