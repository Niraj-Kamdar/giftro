/**
 * The help centre's content and its search, F-143.
 *
 * Content lives in code rather than markdown files for the same reason the
 * blog's does not: it is a small, typed corpus with no authoring workflow, and
 * keeping it as data means the index, the topic pages and the search all read
 * one source. `helpSearch` is pure, so what a query returns is testable
 * without a browser.
 *
 * `/help` is a real route, which is why `help` has always been in
 * RESERVED_HANDLES: a profile there would shadow it.
 */

export type HelpSection = {
  heading: string
  body?: string[]
  /** Ordered steps, rendered as an <ol>. */
  steps?: string[]
  /** One emphasised aside. */
  note?: string
}

export type HelpTopic = {
  slug: string
  title: string
  summary: string
  sections: HelpSection[]
  related?: string[]
}

export const HELP_TOPICS: readonly HelpTopic[] = [
  {
    slug: 'getting-started',
    title: 'Getting started',
    summary: 'What Giftro is, how to make one, and what needs a wallet.',
    sections: [
      {
        heading: 'One page per person',
        body: [
          'A Giftro is your page at giftro.fun/<handle>: your name, role and links, the projects you have shipped, and the badges communities issue you. It is a directory entry as much as a profile, which is why search is public.',
          'Reading and searching never need a wallet. Connecting one is only for making or changing something.',
        ],
      },
      {
        heading: 'Make yours',
        steps: [
          'Open giftro.fun/new and choose a handle.',
          'Fill in your identity: display name, title, a line about you and your links.',
          'Style the animated banner if you want one, then claim the handle.',
          'Connect a wallet and sign the message to save.',
        ],
        note: 'The first save claims the profile for the wallet that made it. After that, only that wallet (or one linked to it) can edit.',
      },
      {
        heading: 'Find your way around',
        body: [
          'giftro.fun/app is search. giftro.fun/<handle> is your public sheet. giftro.fun/<handle>/edit is where you change it, tab by tab. Press ⌘K or Ctrl-K anywhere to jump.',
          'Shortcuts are listed by pressing ?. The editor tour shows the tabs once, when you first arrive.',
        ],
      },
      {
        heading: 'Keep it with you',
        body: [
          'The site installs as an app from your browser menu (INSTALL appears in the corner when the browser offers it). It keeps a small offline shell; nothing private is stored on the device for offline reading.',
        ],
      },
    ],
    related: ['claiming-a-handle', 'account-recovery'],
  },
  {
    slug: 'claiming-a-handle',
    title: 'Claiming a handle',
    summary: 'The rules, what to do when yours is taken, and renaming later.',
    sections: [
      {
        heading: 'The rules',
        body: [
          'A handle is 4 to 32 characters: lowercase letters, numbers and hyphens, not starting or ending with a hyphen. Case and full-width characters are folded to plain lowercase, so GIFTRO and giftro are the same claim.',
          'Some words are reserved because they are real routes or brand names: help, app, admin, new, settings, giftro and the rest of the list in src/lib/validation/handle.ts. Reserved words cannot be claimed by anyone.',
        ],
      },
      {
        heading: 'If it is taken',
        body: [
          'The claim form checks as you type and suggests nothing is stopping you from trying another. Handles are unique, case-insensitively in practice because everything is normalised first.',
          'An organisation that wants a handle somebody is squatting on can request it. A request for a taken handle is accepted on purpose: that is how impersonation gets reported, and an admin can approve the org and rename the incumbent rather than deleting anybody.',
        ],
      },
      {
        heading: 'Renaming later',
        body: [
          'You can change your handle in Settings. The old URL keeps redirecting to the new one, so shared links do not break, and the old handle is never released to somebody else. Renames are rate-limited.',
        ],
      },
      {
        heading: 'For organisations',
        body: [
          'Orgs ask rather than claim: the /new wizard has an organisation path that files a request with contact details and a note. Once approved, the org profile arrives with the identity and banner you drafted.',
        ],
      },
    ],
    related: ['getting-started', 'org-badges'],
  },
  {
    slug: 'org-badges',
    title: 'Badges for orgs',
    summary: 'Who can issue a badge, how it reaches a person, and what it is worth.',
    sections: [
      {
        heading: 'What a badge is',
        body: [
          'A badge is a claim an organisation makes about you: membership, attendance or an award. You cannot write one yourself, which is exactly why it counts: it is the only thing on a sheet that a person cannot simply type in.',
          'Badges carry Aura. A membership, an event attendance and an award are worth different amounts, listed on /methodology.',
        ],
      },
      {
        heading: 'Starting an org',
        steps: [
          'Go to /new and choose the organisation path.',
          'Draft the org identity and banner, and add a contact and a note.',
          'An admin reviews the request. Approval creates the org profile, and can release a handle from an incumbent if you reported impersonation.',
          'Once approved, the org console lives at giftro.fun/<handle>/manage.',
        ],
      },
      {
        heading: 'Issuing and claiming',
        body: [
          'Orgs issue from the console: write or reuse a template, then issue by handle or wallet, one at a time or in a batch. Event check-in can issue attendance badges from a QR code.',
          'Recipients claim through a link or at /claim. The badge then appears on the sheet and in the Aura breakdown. Org roles (owner, issuer, viewer) decide who can do what.',
        ],
        note: 'Issuance is being rolled out surface by surface. If the page you need is not there yet, send feedback from the corner of any page.',
      },
    ],
    related: ['claiming-a-handle', 'aura'],
  },
  {
    slug: 'minting',
    title: 'Minting',
    summary: 'Making your profile permanent as a soulbound Solana asset.',
    sections: [
      {
        heading: 'What minting does',
        body: [
          'A minted profile has a soulbound Metaplex Core asset on Solana recording it. The profile stays free and editable; the mint is an optional permanent artifact of it.',
          'It is soulbound in the strict sense: a permanent freeze delegate with no authority. Nobody can thaw it, Giftro included, and it cannot be transferred or burned.',
        ],
      },
      {
        heading: 'The flow',
        steps: [
          'Connect a Solana wallet that holds a little SOL, on the sheet or in the editor.',
          'Ask for a quote: the price in SOL comes from the live SOL/USD feed, server-side.',
          'Sign one transaction. It contains the asset creation and, if you chose a tier, the donation transfer.',
          'Giftro verifies the asset over DAS before recording it. If the chain does not agree it is yours, frozen and not burned, nothing is recorded.',
        ],
        note: 'There is no server key and Giftro never holds your wallet. You pay network rent plus the donation tier you picked.',
      },
      {
        heading: 'When it goes wrong',
        body: [
          'A rejected or expired transaction costs nothing but the wallet prompt. A mint that fails verification leaves the profile as it was; retry once the RPC is healthy.',
          'Minting runs on devnet during the beta. The cluster is shown in the UI before you sign.',
        ],
      },
    ],
    related: ['aura', 'getting-started'],
  },
  {
    slug: 'aura',
    title: 'Aura',
    summary: 'The credibility number: where it comes from and where it does not.',
    sections: [
      {
        heading: 'What it measures',
        body: [
          'Aura is a credibility signal, not an attention score. It sums verified linked accounts, quests you posted, badges orgs issued you and vouches from resolved cycles. It is meant to answer "is this work real".',
          'It cannot be bought. There is no paid verification, no paid rank and no transferable Aura.',
        ],
      },
      {
        heading: 'Vouches and cycles',
        body: [
          'Vouching runs in cycles: an admin opens one, profiles spend VOTEs on each other, and the deltas are committed atomically. Your VOTE budget comes from your current Aura. /vouch is where you vote, and contest windows are where provisional changes are challenged.',
          'There is no automatic cycle schedule yet; cycles open when an admin opens one.',
        ],
      },
      {
        heading: 'Reading the number',
        body: [
          'Your sheet shows Aura and its breakdown: base, quests, badges and vouches. /methodology publishes every rate, and it is the promise the score keeps, so it is the first place to check when a number surprises you.',
        ],
      },
    ],
    related: ['org-badges', 'minting'],
  },
  {
    slug: 'account-recovery',
    title: 'Account and recovery',
    summary: 'Wallets, sessions, email recovery, export and deletion.',
    sections: [
      {
        heading: 'How signing in works',
        body: [
          'You sign a message with your wallet (SIWS), and Giftro sets an httpOnly session cookie. Nothing about your login is kept in localStorage or the URL. The session expires; signing in again is one signature.',
          'Extra wallets can be linked to one profile in Settings, with one of them as the primary. Ownership checks use the primary owner, so keep at least one wallet you control.',
        ],
      },
      {
        heading: 'Lost access',
        steps: [
          'If you still have any linked wallet, sign in with it and set a new primary.',
          'If you set a contact email, go to /recover and request a magic link. It is single-use and expires.',
          'The link signs you in; from there you can manage wallets and sessions.',
        ],
        note: 'Without a wallet or an email on file there is no backdoor. A support request can help you find the right path, but it cannot restore an account.',
      },
      {
        heading: 'Sessions',
        body: [
          'Settings lists the sessions signed in to your profile and can revoke every other device. Do that first if you think a session leaked.',
        ],
      },
      {
        heading: 'Export and delete',
        body: [
          'Settings can export everything about your account as JSON, and can delete the profile. Deletion releases the handle and cascades the data; it is not reversible. Export first if you might want the content.',
        ],
      },
    ],
    related: ['getting-started', 'claiming-a-handle'],
  },
]

export function helpTopic(slug: string): HelpTopic | undefined {
  return HELP_TOPICS.find((topic) => topic.slug === slug)
}

/** Every word a topic can be found by, lowercased once per call. */
function haystack(topic: HelpTopic): string {
  const parts = [topic.title, topic.summary]
  for (const section of topic.sections) {
    parts.push(section.heading, ...(section.body ?? []), ...(section.steps ?? []))
    if (section.note) parts.push(section.note)
  }
  return parts.join('\n').toLowerCase()
}

/**
 * All query words must appear somewhere in the topic, so "mint solana"
 * narrows instead of widening. An empty query returns the index unchanged.
 */
export function helpSearch(query: string, limit = HELP_TOPICS.length): HelpTopic[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return HELP_TOPICS.slice(0, limit)

  return HELP_TOPICS.filter((topic) => {
    const text = haystack(topic)
    return words.every((word) => text.includes(word))
  }).slice(0, limit)
}
