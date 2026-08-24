import { listOrgRequests } from '../db/orgRequest'
import { getProfileStats, getSignupsByDay } from '../db/stats'
import { json } from './http'

const SIGNUPS_WINDOW_DAYS = 30

export async function handleGetStats(db: D1Database): Promise<Response> {
  const [stats, signupsByDay, pendingOrgRequests] = await Promise.all([
    getProfileStats(db),
    getSignupsByDay(db, SIGNUPS_WINDOW_DAYS),
    listOrgRequests(db, 'PENDING'),
  ])

  return json({ ...stats, signupsByDay, pendingOrgRequests: pendingOrgRequests.length })
}
