/**
 * The upload endpoint and the public media route against real D1 and real
 * (miniflare-emulated) R2.
 *
 * What is worth testing here is the gate and the identity of an object: only
 * the owner may write under a profile's key, the same bytes always land under
 * the same key, and what comes back out is exactly what went in with a cache
 * header that can never be wrong because keys are content-addressed.
 */

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleGetMedia } from '../../src/lib/api/media'
import { handlePatchProfile } from '../../src/lib/api/profile'
import { handleUpload } from '../../src/lib/api/upload'
import { findProfileByHandle, insertProfile } from '../../src/lib/db/profile'
import { type ApiErrorBody, expectStatus, patch, truncate } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'

/** Minimal valid signatures; the validator only reads the leading bytes. */
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x02, 0x03])
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01])

let session: Awaited<ReturnType<typeof createSessionFixture>>

beforeAll(() => {
  session = createSessionFixture()
})

/** R2 has no TRUNCATE; the tests start from an empty bucket by deleting keys. */
async function clearBucket(): Promise<void> {
  const listed = await env.MEDIA.list()
  if (listed.objects.length > 0) {
    await env.MEDIA.delete(listed.objects.map((object) => object.key))
  }
}

beforeEach(async () => {
  await truncate(env.DB)
  await clearBucket()
})

async function seedProfile(ownerId: string | null = WALLET) {
  const result = await insertProfile(
    env.DB,
    { handle: 'niraj', kind: 'USER', displayName: 'NIRAJ KAMDAR', joinedOn: '2021-03-01' },
    ownerId,
  )
  if (!result.ok) throw new Error('seed failed')
  return result.profile
}

function uploadRequest(
  bytes: Uint8Array,
  {
    handle = 'niraj',
    kind = 'banner',
    type = 'image/gif',
    token,
  }: { handle?: string; kind?: string; type?: string; token?: string } = {},
): Request {
  const form = new FormData()
  form.set('handle', handle)
  form.set('kind', kind)
  form.set('file', new File([new Uint8Array(bytes)], 'banner.gif', { type }))

  return new Request('https://giftro.fun/api/upload', {
    method: 'POST',
    body: form,
    headers: token ? authHeaders(token) : {},
  })
}

type UploadBody = { url: string; key: string; contentType: string; size: number }

describe('POST /api/upload', () => {
  it('stores the owner’s image and returns the public URL', async () => {
    await seedProfile()
    const response = await handleUpload(
      env.DB,
      env.MEDIA,
      uploadRequest(GIF, { token: await session.walletToken(WALLET) }),
      session.config,
    )
    const body = await expectStatus<UploadBody>(response, 201)

    expect(body.key).toMatch(/^profiles\/niraj\/banner-[0-9a-f]{32}\.gif$/)
    expect(body.url).toBe(`https://giftro.fun/media/${body.key}`)
    expect(body.contentType).toBe('image/gif')
    expect(body.size).toBe(GIF.length)

    const stored = await env.MEDIA.get(body.key)
    expect(stored).not.toBeNull()
    expect(new Uint8Array(await stored!.arrayBuffer())).toEqual(GIF)
    expect(stored!.httpMetadata?.contentType).toBe('image/gif')
    expect(stored!.httpMetadata?.cacheControl).toContain('immutable')
  })

  it('is content-addressed: the same bytes reuse the key, different bytes do not', async () => {
    await seedProfile()
    const token = await session.walletToken(WALLET)
    const send = (bytes: Uint8Array, type: string) =>
      handleUpload(env.DB, env.MEDIA, uploadRequest(bytes, { token, type }), session.config)

    const first = await expectStatus<UploadBody>(await send(GIF, 'image/gif'), 201)
    const again = await expectStatus<UploadBody>(await send(GIF, 'image/gif'), 201)
    const different = await expectStatus<UploadBody>(await send(PNG, 'image/png'), 201)

    expect(again.key).toBe(first.key)
    expect(different.key).not.toBe(first.key)
    // PNG bytes keep the PNG extension even when the filename says .gif.
    expect(different.key).toMatch(/\.png$/)
  })

  it('refuses an anonymous request', async () => {
    await seedProfile()
    const response = await handleUpload(env.DB, env.MEDIA, uploadRequest(GIF), session.config)
    expect(response.status).toBe(401)
  })

  it('refuses a signed-in wallet that does not own the profile', async () => {
    await seedProfile()
    const response = await handleUpload(
      env.DB,
      env.MEDIA,
      uploadRequest(GIF, { token: await session.walletToken(OTHER_WALLET) }),
      session.config,
    )
    await expectStatus<ApiErrorBody>(response, 403)
    expect((await env.MEDIA.list()).objects).toHaveLength(0)
  })

  it('refuses a handle that does not exist, without revealing why', async () => {
    const response = await handleUpload(
      env.DB,
      env.MEDIA,
      uploadRequest(GIF, { handle: 'nobody', token: await session.walletToken(WALLET) }),
      session.config,
    )
    await expectStatus<ApiErrorBody>(response, 404)
  })

  it('rejects a declared MIME that disagrees with the bytes', async () => {
    await seedProfile()
    const response = await handleUpload(
      env.DB,
      env.MEDIA,
      uploadRequest(PNG, { type: 'image/gif', token: await session.walletToken(WALLET) }),
      session.config,
    )
    const body = await expectStatus<ApiErrorBody>(response, 422)
    expect(body.error.fields).toEqual([{ field: 'file', reason: 'TYPE_MISMATCH' }])
  })

  it('rejects bytes that are not an image at all', async () => {
    await seedProfile()
    const response = await handleUpload(
      env.DB,
      env.MEDIA,
      uploadRequest(new TextEncoder().encode('<svg onload="x()">'), {
        token: await session.walletToken(WALLET),
      }),
      session.config,
    )
    const body = await expectStatus<ApiErrorBody>(response, 422)
    expect(body.error.fields).toEqual([{ field: 'file', reason: 'UNSUPPORTED_TYPE' }])
  })

  it('caps the file at 2 MB', async () => {
    await seedProfile()
    const oversized = new Uint8Array(2 * 1024 * 1024 + 1)
    oversized.set(GIF)

    const response = await handleUpload(
      env.DB,
      env.MEDIA,
      uploadRequest(oversized, { token: await session.walletToken(WALLET) }),
      session.config,
    )
    await expectStatus<ApiErrorBody>(response, 413)
  })

  it('rejects an unknown kind', async () => {
    await seedProfile()
    const response = await handleUpload(
      env.DB,
      env.MEDIA,
      uploadRequest(GIF, { kind: 'wallpaper', token: await session.walletToken(WALLET) }),
      session.config,
    )
    await expectStatus<ApiErrorBody>(response, 422)
  })

  it('stores an avatar under the avatar key the identity form uses', async () => {
    await seedProfile()
    const response = await handleUpload(
      env.DB,
      env.MEDIA,
      uploadRequest(PNG, { kind: 'avatar', type: 'image/png', token: await session.walletToken(WALLET) }),
      session.config,
    )
    const body = await expectStatus<UploadBody>(response, 201)

    expect(body.key).toMatch(/^profiles\/niraj\/avatar-[0-9a-f]{32}\.png$/)
    expect((await env.MEDIA.get(body.key))?.httpMetadata?.contentType).toBe('image/png')
  })
})

describe('GET /media/<key>', () => {
  async function upload(): Promise<UploadBody> {
    await seedProfile()
    const response = await handleUpload(
      env.DB,
      env.MEDIA,
      uploadRequest(GIF, { token: await session.walletToken(WALLET) }),
      session.config,
    )
    return expectStatus<UploadBody>(response, 201)
  }

  it('serves the stored bytes with an immutable cache and the validated type', async () => {
    const { key } = await upload()
    const response = await handleGetMedia(env.MEDIA, key, new Request(`https://giftro.fun/media/${key}`))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/gif')
    expect(response.headers.get('cache-control')).toContain('immutable')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('etag')).toBe(`"${key}"`)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(GIF)
  })

  it('answers a matching If-None-Match with 304 and no body', async () => {
    const { key } = await upload()
    const request = new Request(`https://giftro.fun/media/${key}`, {
      headers: { 'if-none-match': `"${key}"` },
    })
    const response = await handleGetMedia(env.MEDIA, key, request)

    expect(response.status).toBe(304)
    expect(response.headers.get('cache-control')).toContain('immutable')
    expect(await response.text()).toBe('')
  })

  it('404s a key that was never uploaded', async () => {
    const key = 'profiles/niraj/banner-0123456789abcdef0123456789abcdef.gif'
    const response = await handleGetMedia(env.MEDIA, key, new Request(`https://giftro.fun/media/${key}`))
    expect(response.status).toBe(404)
  })

  it('404s anything outside the upload key shape rather than looking it up', async () => {
    await upload()
    for (const key of ['', 'profiles/niraj/secret.gif', 'profiles/niraj/banner-../../x.gif']) {
      const response = await handleGetMedia(env.MEDIA, key, new Request('https://giftro.fun/media/x'))
      expect(response.status).toBe(404)
    }
  })
})

describe('the URL round-trips onto the profile', () => {
  it('is what the banner PATCH stores, which is what the sheet reads', async () => {
    await seedProfile()
    const token = await session.walletToken(WALLET)
    const uploaded = await expectStatus<UploadBody>(
      await handleUpload(env.DB, env.MEDIA, uploadRequest(GIF, { token }), session.config),
      201,
    )

    const response = await handlePatchProfile(
      env.DB,
      'niraj',
      patch({ bannerUrl: uploaded.url }, authHeaders(token)),
      session.config,
    )
    const profile = await expectStatus<{ bannerUrl: string }>(response, 200)

    expect(profile.bannerUrl).toBe(uploaded.url)
    expect((await findProfileByHandle(env.DB, 'niraj'))?.bannerUrl).toBe(uploaded.url)
  })
})
