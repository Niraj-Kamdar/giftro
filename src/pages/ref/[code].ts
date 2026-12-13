import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { cookieOptionsFromRequest } from '../../lib/auth/session'
import { findReferralTarget, referralCookie } from '../../lib/growth/referral'

export const prerender = false

// F-103: the shareable half of a referral. It looks the code up, sets a
// bounded attribution cookie and sends the visitor to the inviter's sheet.
// An unknown code is a plain redirect home with no cookie -- it must not
// reveal which codes exist, and it must never redirect anywhere the code
// itself contains.
export const GET: APIRoute = async ({ params, request }) => {
  const target = await findReferralTarget(env.DB, params.code ?? '')

  if (!target) {
    return new Response(null, {
      status: 302,
      headers: { location: '/', 'cache-control': 'no-store' },
    })
  }

  const { secure } = cookieOptionsFromRequest(request)
  return new Response(null, {
    status: 302,
    headers: {
      location: `/${target.handle}`,
      'set-cookie': referralCookie(target.code, secure),
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
    },
  })
}
