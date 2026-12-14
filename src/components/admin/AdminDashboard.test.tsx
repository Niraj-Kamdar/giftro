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
  'INVITES',
  'PARTNERS',
  'NEWSLETTER',
  'MAIL QUEUE',
  'AUDIT',
] as const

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

  it('renders the view behind the tab, not just the pressed button', () => {
    window.location.hash = '#blogs'
    render(<AdminDashboard requests={[]} />)

    expect(screen.getByText('BLOGS VIEW')).toBeTruthy()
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
})
