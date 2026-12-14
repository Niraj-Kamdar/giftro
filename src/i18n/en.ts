/**
 * The English dictionary is the source of truth for the i18n layer.
 *
 * - Every message key the app can ask for lives here. `MessageKey` is derived
 *   from this object, so `t('typo')` is a type error and another locale cannot
 *   invent a key English does not define.
 * - Other locales are `Partial<Record<MessageKey, string>>`: they translate
 *   what they can and fall back to this file for the rest.
 * - Values are plain text with `{name}` placeholders. Keep markup out of a
 *   message: the page composes the template around it, not inside it.
 */
export const en = {
  // ---- Document defaults (Base.astro) -------------------------------------
  'meta.title': 'Giftro — the Solana-native directory of people',
  'meta.description':
    'Search the people building on Solana, open their giftro, and claim the handle you want. Links, shipped work and the badges their communities issued are on one page.',

  // ---- Shared chrome ------------------------------------------------------
  'nav.blogs': 'BLOGS',
  'nav.help': 'HELP',
  'nav.leaderboard': 'LEADERBOARD',
  'nav.orgs': 'ORGS',
  'nav.badges': 'BADGES',
  'nav.places': 'PLACES',
  'nav.random': 'A random giftro',
  'nav.appShort': 'APP',
  'nav.app': 'LAUNCH APP',

  'locale.switch': 'Switch language to {language}',
  'locale.en': 'English',
  'locale.ar': 'العربية',

  'footer.builtBy': 'BUILT BY',
  'footer.star': 'STAR ON GITHUB',
  'footer.terms': 'TERMS',
  'footer.privacy': 'PRIVACY',
  'footer.supporters': 'SUPPORTERS',
  'footer.changelog': 'CHANGELOG',
  'footer.status': 'STATUS',
  'footer.waitlist': 'WAITLIST',
  'footer.new': 'NEW GIFTRO',

  // ---- Landing (src/pages/index.astro) ------------------------------------
  'landing.hero.eyebrow': 'A SOLANA-NATIVE DIRECTORY OF PEOPLE',
  // The hero is one sentence split around a <br /> and the accent span, so a
  // translation can move the words but not the layout.
  'landing.hero.titleLead': 'Find anyone',
  'landing.hero.titleIn': 'in',
  'landing.hero.titleAccent': 'web3',
  'landing.hero.body':
    "Search the people building on Solana and open their giftro — their links, the work they've shipped, and the badges their communities issued them. If the handle you type is free, it's yours in one click.",
  'landing.hero.searchHint': 'Searching needs no wallet. You only connect one to make your own.',

  'landing.peek.label': 'A GIFTRO',
  'landing.peek.caption': 'this, at your handle',

  'landing.parts.heading': "What's on a giftro",
  'landing.parts.intro': 'Four things. Three of them you write yourself.',
  'landing.parts.identity.title': 'IDENTITY',
  'landing.parts.identity.body':
    'Your name, your role, a line about yourself, and every handle you own — X, GitHub, Telegram, your site — as icons instead of pasted URLs. The link-in-bio part, done properly.',
  'landing.parts.quests.title': 'QUEST LOG',
  'landing.parts.quests.body':
    'Post the projects and writing you want seen, and pin the few that should land first. Pinning is curation — the rest still counts toward your Aura.',
  'landing.parts.badges.title': 'BADGES',
  'landing.parts.badges.body':
    'The part you do not write yourself. The communities you belong to issue memberships, attendance and awards; you wear them, and they carry Aura. Issuance not built yet.',
  'landing.parts.banner.title': 'ANIMATED BANNER',
  'landing.parts.banner.body':
    'The typing intro Giftro started as, still here. It sits at the top of your giftro, and it drops into a GitHub README as a GIF.',

  'landing.aura.heading': 'Two ways to earn Aura',
  'landing.aura.body':
    'What you post, and what a community issues you. Both count, because an award someone else handed you is more proof of work than a line you typed — not less. A thousand Aura is a level.',
  'landing.aura.postedHeading': 'YOU POST',
  'landing.aura.issuedHeading': 'AN ORG ISSUES',
  'landing.aura.levelHeading': 'A LEVEL',
  'landing.aura.levelLabel': 'AURA',
  'landing.aura.xp.project': 'PROJECT',
  'landing.aura.xp.content': 'CONTENT',
  'landing.aura.xp.award': 'AWARD',
  'landing.aura.xp.membership': 'MEMBERSHIP',
  'landing.aura.xp.attendance': 'ATTENDANCE',
  'landing.aura.note':
    "Pinning is curation, so hiding a quest doesn't deflate your level either. Badge Aura lands with issuance — nothing issues badges yet.",

  'landing.directory.heading': 'A directory, not a link list',
  'landing.directory.body':
    'One giftro is a better link-in-bio. All of them together are an index of who is actually in this space and which communities they belong to — because a badge is a claim someone else backed, not one you wrote about yourself.',
  'landing.directory.cta': 'OPEN THE DIRECTORY',
  'landing.directory.point1':
    'Search by handle, by name, or by what someone does. It runs over every claimed giftro, needs no wallet, and is free.',
  'landing.directory.point2':
    'Communities award badges to the people who showed up, built, or won — and the same search then finds people by the orgs they belong to. {note}',
  'landing.directory.point2Note': 'Lands with issuance.',
  'landing.directory.point3': 'Connecting with someone stops being a cold DM into the void.',

  'landing.mint.eyebrow': 'OPTIONAL · THE ONLY PAID PART',
  'landing.mint.heading': 'Etch it into Solana',
  'landing.mint.body':
    'Listing is free forever. Minting writes your giftro on-chain as a soulbound token — bound to your wallet, impossible to transfer away. Aura farming, except the receipts are permanent. Skip it and nothing on your page stops working.',
  'landing.mint.bodySecondary':
    "You pay Solana's network rent (about 0.003 SOL) either way. The donation on top is optional, starts at $1, and is what funds building this — the same way any other open-source project you like keeps its lights on.",
  'landing.mint.pricing': 'PRICING',
  'landing.mint.free': 'FREE',
  'landing.mint.toList': 'to list',
  'landing.mint.note':
    'Minting costs network rent. Donating on top is optional — $1, $5, $10, or nothing at all.',

  'landing.claim.heading': 'Take your handle',
  'landing.claim.body': "It becomes your URL, and it's the one thing you can't change later.",

  // ---- Help centre (src/pages/help/) -------------------------------------
  'help.meta.title': 'Help centre — Giftro',
  'help.meta.titleQuery': 'Help: {query} — Giftro',
  'help.meta.description':
    'Getting started, claiming a handle, org badges, minting, Aura, and account recovery.',
  'help.heading': 'HELP CENTRE',
  'help.subtitle': 'START HERE · {count} TOPICS · SEARCH THE WHOLE TEXT',
  'help.search.label': 'Search help',
  'help.search.placeholder': 'a handle, minting, recovery…',
  'help.search.submit': 'SEARCH',
  'help.results.all': '{count} TOPICS',
  'help.results.match': '{count} MATCHING “{query}”',
  'help.clear': 'CLEAR',
  'help.empty.before': 'Nothing matched. Try a shorter phrase, or browse all {count} topics from',
  'help.empty.link': 'the index',
  'help.empty.after': '.',
  'help.topic.metaTitle': '{topic} — Giftro help',
  'help.topic.back': 'HELP CENTRE',
  'help.topic.related': 'RELATED',
} as const

export type MessageKey = keyof typeof en
