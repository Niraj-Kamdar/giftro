import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { handleDrainMail } from '../../../../lib/api/notification'
import {
  selectEmailSenderFromEnv,
  type MailEnvironment,
} from '../../../../lib/notification/sender'

export const prerender = false

/**
 * One manual delivery pass. The sender is decided here, from configuration,
 * and `null` is a legitimate answer: the handler then reports it and touches
 * no row, so a deployment with no provider cannot send by accident.
 */
export const POST: APIRoute = () =>
  handleDrainMail(
    env.DB,
    selectEmailSenderFromEnv(env as unknown as MailEnvironment, import.meta.env.DEV),
  )
