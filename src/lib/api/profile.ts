import { revokeSessionsFor, type SessionConfig } from '../auth/session'
import { requireProfileOwner, resolveAuthenticatedWallet } from '../auth/ownership'
import {
  deleteProfileByHandle,
  findProfileByHandle,
  findProfileByOwnerId,
  insertProfile,
  listProfilesPage,
  updateProfileByHandle,
} from '../db/profile'
import { replaceProfileSkills } from '../db/skills'
import { normalizeHandle } from '../validation/handle'
import { isRecord } from '../validation/field'
import { listControllingWallets } from '../db/wallet'
import { findUsableInviteByHash, insertProfileWithInvite, inviteRequired } from '../db/invite'
import { hashInviteCode, normalizeInviteCode } from '../invite/code'
import {
  parseProfileCreate,
  parseProfilePatch,
  PROFILE_KINDS,
  type ProfileKind,
} from '../validation/profile'
import { drainWebhookOutbox, type WebhookDeliveryOptions } from '../webhook/deliver'
import { enqueueProfileUpdated } from '../webhook/store'
import { attributeReferral, readReferralCode } from '../growth/referral'
import { canUseTheme, listThemeOwnership } from '../growth/themes'
import { isPremiumTheme, resolveAppearance } from '../sheet/appearance'
import { apiError, invalidBody, json, noContent, notFound, readJsonBody, runWrite } from './http'

/**
 * Framework-free handlers: they take a `D1Database` rather than reaching for a
 * binding, so the whole request path is exercisable in tests without booting
 * the Astro worker. The files under `src/pages/api` do nothing but wire `env.DB`
 * into these.
 *
 * Lookups normalise the incoming handle but do not validate it — a request for
 * a charset-invalid or reserved handle should 404 like any other miss, not 400.
 */

export async function handleCreateProfile(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth.response

  // One profile per wallet — a second POST from the same wallet is a mistake
  // to report, not a second sheet to create.
  if (await findProfileByOwnerId(db, auth.wallet.walletAddress)) {
    return apiError(409, 'ALREADY_HAS_PROFILE', 'This wallet already owns a profile.')
  }

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseProfileCreate(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  // A premium theme needs an OWNED record, and a profile that does not exist
  // yet cannot own one. The schema trigger is the last word; this turns its
  // refusal into a field error instead of a 500.
  if (parsed.value.appearance && isPremiumTheme(resolveAppearance(parsed.value.appearance).theme)) {
    return invalidBody([{ field: 'appearance.theme', reason: 'THEME_NOT_OWNED' }])
  }

  // F-034: the invite code rides in the same body but is not a profile field --
  // `parseProfileCreate` ignores it, and it is read here so a code is never
  // stored on the profile itself.
  const rawInvite = isRecord(body.body) ? body.body.inviteCode : undefined
  if (rawInvite !== undefined && rawInvite !== null && typeof rawInvite !== 'string') {
    return invalidBody([{ field: 'inviteCode', reason: 'EXPECTED_STRING' }])
  }
  const inviteCode =
    typeof rawInvite === 'string' && rawInvite.trim() ? normalizeInviteCode(rawInvite) : null

  // Gating is a database fact (a live gated wave exists), so turning a beta on
  // or off is an admin write rather than a deploy.
  if ((await inviteRequired(db)) && !inviteCode) {
    return invalidBody([{ field: 'inviteCode', reason: 'REQUIRED' }])
  }

  let codeId: string | null = null
  if (inviteCode) {
    const usable = await findUsableInviteByHash(db, await hashInviteCode(inviteCode))
    if (!usable) return invalidBody([{ field: 'inviteCode', reason: 'INVALID' }])
    codeId = usable.id
  }

  const result = codeId
    ? await insertProfileWithInvite(db, parsed.value, auth.wallet.walletAddress, codeId)
    : await insertProfile(db, parsed.value, auth.wallet.walletAddress)

  if (!result.ok) {
    switch (result.reason) {
      case 'HANDLE_TAKEN':
        return apiError(409, 'HANDLE_TAKEN', `The handle "${parsed.value.handle}" is already taken.`)
      case 'WALLET_TAKEN':
        return apiError(409, 'ALREADY_HAS_PROFILE', 'This wallet already controls a profile.')
      case 'INVITE_INVALID':
      case 'INVITE_EXHAUSTED':
        // The pre-check passed and the trigger refused: somebody took the last
        // seat in between. Same answer as an unusable code.
        return invalidBody([{ field: 'inviteCode', reason: 'INVALID' }])
    }
  }

  // Skills are rows, not a column, so they are written after the profile they
  // hang off exists. A create that carries none skips the write entirely.
  const skills = parsed.value.skills
  if (skills && skills.length > 0) {
    await replaceProfileSkills(db, result.profile.id, skills)
  }

  // F-103: the referral cookie is read once, after the row exists (the edge
  // points at a profile). A bad, expired or self-referring code is silently
  // ignored: claiming a handle must never fail because of an attribution
  // cookie, and the answer must not reveal which codes exist.
  try {
    await attributeReferral(db, {
      profileId: result.profile.id,
      wallet: auth.wallet.walletAddress,
      rawCode: readReferralCode(request),
    })
  } catch (error) {
    console.warn('[referral] could not attribute profile', result.profile.id, error)
  }

  return json({ ...result.profile, ...(skills ? { skills } : {}) }, 201, {
    location: `/api/profile/${result.profile.handle}`,
  })
}

const MAX_PAGE_SIZE = 100

export async function handleListProfiles(db: D1Database, url: URL): Promise<Response> {
  const kind = url.searchParams.get('kind')
  if (kind !== null && !PROFILE_KINDS.includes(kind as ProfileKind)) {
    return invalidBody([{ field: 'kind', reason: 'NOT_ALLOWED' }])
  }

  const page = Math.max(0, Number(url.searchParams.get('page') ?? '0') || 0)
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Number(url.searchParams.get('pageSize') ?? '50') || 50),
  )
  const q = url.searchParams.get('q') ?? undefined

  const { profiles, total } = await listProfilesPage(db, {
    page,
    pageSize,
    q,
    kind: (kind as ProfileKind | null) ?? undefined,
  })

  return json({ profiles, total })
}

export async function handleGetProfile(db: D1Database, handle: string): Promise<Response> {
  const profile = await findProfileByHandle(db, normalizeHandle(handle))
  return profile ? json(profile) : notFound('profile')
}

export async function handlePatchProfile(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
  delivery?: WebhookDeliveryOptions,
): Promise<Response> {
  const existing = await findProfileByHandle(db, normalizeHandle(handle))
  if (!existing) return notFound('profile')

  const owned = await requireProfileOwner(db, existing, request, config)
  if (!owned.ok) return owned.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseProfilePatch(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  // The 0026 trigger refuses a premium theme without an OWNED row. Checking
  // first keeps that refusal a 422 field error instead of a 500 from the
  // generic D1 write envelope; the trigger stays as the real gate.
  if (parsed.value.appearance) {
    const theme = resolveAppearance(parsed.value.appearance).theme
    if (!canUseTheme(theme, await listThemeOwnership(db, owned.profile.id))) {
      return invalidBody([{ field: 'appearance.theme', reason: 'THEME_NOT_OWNED' }])
    }
  }

  // `skills` is not a column: it is split off here and written to its own
  // table, while the rest goes through the ordinary profile UPDATE.
  const { skills, ...patch } = parsed.value

  const profile = await updateProfileByHandle(db, owned.profile.handle, patch)
  if (!profile) return notFound('profile')

  if (skills !== undefined) {
    const written = await runWrite(() =>
      replaceProfileSkills(db, profile.id, skills),
    )
    if (!written.ok) return written.response
  }

  if (Object.keys(parsed.value).length > 0) {
    // An empty patch changed nothing, and the rev contract says it must not
    // look like an update to subscribers either.
    try {
      await enqueueProfileUpdated(db, profile)
    } catch {
      console.warn('[webhook] could not enqueue profile.updated')
    }
    await drainWebhookOutbox(db, delivery)
  }
  return json(skills !== undefined ? { ...profile, skills } : profile)
}

export async function handleDeleteProfile(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const existing = await findProfileByHandle(db, normalizeHandle(handle))
  if (!existing) return notFound('profile')

  const owned = await requireProfileOwner(db, existing, request, config)
  if (!owned.ok) return owned.response

  // Typing the handle is the last confirmation before something irreversible.
  // Enforced here, not only in the form: a stray DELETE with a valid cookie
  // should still have to say what it is deleting.
  const body = await readJsonBody(request)
  if (!body.ok) return body.response
  const confirm = isRecord(body.body) ? body.body.confirmHandle : undefined
  if (typeof confirm !== 'string' || confirm.trim().toLowerCase() !== owned.profile.handle) {
    return invalidBody([{ field: 'confirmHandle', reason: 'INVALID' }])
  }

  // Read before the delete: the rows cascade, and a revoked session list is
  // the one thing that has to outlive them.
  const wallets = await listControllingWallets(db, owned.profile)

  const deleted = await deleteProfileByHandle(db, owned.profile.handle)
  if (!deleted) return notFound('profile')

  // The thing those cookies proved ownership of is gone. Revoke every session
  // for every wallet that controlled it, not just this request's token: a
  // second browser -- or a second linked wallet -- would otherwise keep a
  // valid identity for a profile that no longer exists. Best effort by design
  // (see `revokeSessionsFor`).
  for (const address of wallets) await revokeSessionsFor(config, address)

  return noContent()
}
