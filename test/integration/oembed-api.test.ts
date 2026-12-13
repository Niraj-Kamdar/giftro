import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { handleOembed } from '../../src/lib/embed/oembed'
import { truncate } from '../helpers/api'

const db = () => env.DB

const oembed = (query: string) =>
  handleOembed(db(), new Request(`https://giftro.fun/api/oembed?${query}`))

beforeEach(async () => {
  await truncate(db())
  await db()
    .prepare(
      `INSERT INTO profile (id, handle, kind, display_name, joined_on, created_at, updated_at)
       VALUES ('p1', 'niraj', 'USER', 'Niraj', '2021-03-01', 'x', 'x')`,
    )
    .run()
})

describe('GET /api/oembed', () => {
  it('returns the iframe payload for a sheet, publicly cacheable', async () => {
    const response = await oembed(`url=${encodeURIComponent('https://giftro.fun/niraj')}`)

    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    expect(response.headers.get('cache-control')).toContain('max-age')

    const payload = (await response.json()) as { html: string; title: string; width: number }
    expect(payload.title).toBe('Niraj on Giftro')
    expect(payload.html).toContain('src="https://giftro.fun/embed/niraj"')
    expect(payload.width).toBe(480)
  })

  it('honours maxwidth and maxheight', async () => {
    const response = await oembed(
      `url=${encodeURIComponent('https://giftro.fun/niraj')}&maxwidth=320&maxheight=400`,
    )
    const payload = (await response.json()) as { width: number; height: number }
    expect(payload).toMatchObject({ width: 320, height: 400 })
  })

  it('404s an unknown profile and a URL that is not ours', async () => {
    expect((await oembed(`url=${encodeURIComponent('https://giftro.fun/nobody')}`)).status).toBe(404)
    expect((await oembed(`url=${encodeURIComponent('https://other.example/niraj')}`)).status).toBe(
      404,
    )
  })

  it('400s without a url and 501s a format it cannot produce', async () => {
    expect((await oembed('')).status).toBe(400)
    expect(
      (await oembed(`url=${encodeURIComponent('https://giftro.fun/niraj')}&format=xml`)).status,
    ).toBe(501)
  })
})
