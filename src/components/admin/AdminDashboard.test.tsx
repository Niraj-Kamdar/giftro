// The dashboard's tab strip is navigation, so it has to survive a reload and
// the back button. These tests pin the hash mapping and the two directions of
// sync: hash → tab on load/back, tab → hash on click.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./BlogPosts', () => ({ BlogPosts: () => <p>BLOGS VIEW</p> }))
vi.mock('./OrgQueue', () => ({ OrgQueue: () => <p>ORG QUEUE VIEW</p> }))
vi.mock('./StatsOverview', () => ({ StatsOverview: () => <p>OVERVIEW VIEW</p> }))
vi.mock('./ModerationQueue', () => ({ ModerationQueue: () => <p>MODERATION VIEW</p> }))
vi.mock('./AuditLog', () => ({ AuditLog: () => <p>AUDIT VIEW</p> }))
vi.mock('./VouchCycle', () => ({ VouchCycle: () => <p>VOUCH VIEW</p> }))
vi.mock('./BadgeDisputes', () => ({ BadgeDisputes: () => <p>DISPUTES VIEW</p> }))
vi.mock('./TrustReview', () => ({ TrustReview: () => <p>TRUST VIEW</p> }))
vi.mock('./Invites', () => ({ Invites: () => <p>INVITES VIEW</p> }))
vi.mock('./PartnerRequests', () => ({ PartnerRequests: () => <p>PARTNERS VIEW</p> }))
vi.mock('./Newsletter', () => ({ Newsletter: () => <p>NEWSLETTER VIEW</p> }))
vi.mock('./MailQueue', () => ({ MailQueue: () => <p>MAIL QUEUE VIEW</p> }))
vi.mock('../org/OrgVerification', () => ({ OrgVerification: () => <p>ORGS VIEW</p> }))
vi.mock('../growth/GrowthAdmin', () => ({ GrowthAdmin: () => <p>GROWTH VIEW</p> }))
vi.mock('./ProfileGrid', () => ({ ProfileGrid: () => <p>PROFILES VIEW</p> }))

import { AdminDashboard } from './AdminDashboard'

const TABS = [
  'ORG QUEUE',
  'PROFILES',
  'OVERVIEW',
  'BLOGS',
  'ORGS',
  'MODERATION',
  'TRUST',
  'DISPUTES',
  'VOUCH',
  'GROWTH',
  'INVITES',
  'PARTNERS',
  'NEWSLETTER',
  'MAIL QUEUE',
  'AUDIT',
] as const

/** Every tab must mount its own view, not fall through to the default. */
const VIEWS: Record<(typeof TABS)[number], string> = {
  'ORG QUEUE': 'ORG QUEUE VIEW',
  PROFILES: 'PROFILES VIEW',
  OVERVIEW: 'OVERVIEW VIEW',
  BLOGS: 'BLOGS VIEW',
  ORGS: 'ORGS VIEW',
  MODERATION: 'MODERATION VIEW',
  TRUST: 'TRUST VIEW',
  DISPUTES: 'DISPUTES VIEW',
  VOUCH: 'VOUCH VIEW',
  GROWTH: 'GROWTH VIEW',
  INVITES: 'INVITES VIEW',
  PARTNERS: 'PARTNERS VIEW',
  NEWSLETTER: 'NEWSLETTER VIEW',
  'MAIL QUEUE': 'MAIL QUEUE VIEW',
  AUDIT: 'AUDIT VIEW',
}

/** The documented scheme: lowercase, spaces to hyphens. */
const slug = (tab: string) => tab.toLowerCase().replace(/ /g, '-')

beforeEach(() => {
  window.location.hash = ''
})

afterEach(cleanup)

describe('AdminDashboard tab URLs', () => {
  it.each(TABS)('opens %s from its hash', (tab) => {
    window.location.hash = `#${slug(tab)}`
    render(<AdminDashboard requests={[]} />)

    expect(screen.getByRole('button', { name: tab })).toHaveAttribute('aria-pressed', 'true')
  })

  it.each(TABS)('renders the %s view behind the tab', async (tab) => {
    window.location.hash = `#${slug(tab)}`
    render(<AdminDashboard requests={[]} />)

    // PROFILES goes through React.lazy, so its view arrives a tick later.
    expect(await screen.findByText(VIEWS[tab])).toBeTruthy()
  })

  it('falls back to the org queue for an unknown hash', () => {
    window.location.hash = '#not-a-tab'
    render(<AdminDashboard requests={[]} />)

    expect(screen.getByRole('button', { name: 'ORG QUEUE' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByText('ORG QUEUE VIEW')).toBeTruthy()
  })

  it('writes the hash on click and follows the back button', () => {
    render(<AdminDashboard requests={[]} />)

    fireEvent.click(screen.getByRole('button', { name: 'OVERVIEW' }))
    expect(window.location.hash).toBe('#overview')
    expect(screen.getByText('OVERVIEW VIEW')).toBeTruthy()

    // Back restores the previous entry; pushState entries fire popstate.
    window.location.hash = '#org-queue'
    fireEvent(window, new Event('popstate'))
    expect(screen.getByText('ORG QUEUE VIEW')).toBeTruthy()
  })

  it('follows a hand-edited hash through hashchange as well as popstate', () => {
    render(<AdminDashboard requests={[]} />)

    window.location.hash = '#trust'
    fireEvent(window, new Event('hashchange'))

    expect(screen.getByText('TRUST VIEW')).toBeTruthy()
  })

  it('does not push a history entry when the hash already names the tab', () => {
    window.location.hash = '#overview'
    const push = vi.spyOn(window.history, 'pushState')
    render(<AdminDashboard requests={[]} />)

    fireEvent.click(screen.getByRole('button', { name: 'OVERVIEW' }))

    expect(push).not.toHaveBeenCalled()
    push.mockRestore()
  })
})
