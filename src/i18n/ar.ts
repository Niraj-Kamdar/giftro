import type { MessageKey } from './en'

/**
 * A deliberately partial Arabic dictionary.
 *
 * It exists to exercise the two things a partial locale has to get right:
 * fallback (any key missing here renders the English message) and RTL (the
 * document direction comes from the locale, not from the text). Translating
 * the whole app is not the goal of this scaffold.
 *
 * Typed as `Partial<Record<MessageKey, string>>`, so a key English does not
 * define is a compile error rather than a message nobody can ever ask for.
 */
export const ar: Partial<Record<MessageKey, string>> = {
  'meta.title': 'Giftro — دليل الأشخاص الأصلي على سولانا',

  'nav.blogs': 'المدونة',
  'nav.help': 'المساعدة',
  'nav.leaderboard': 'المتصدرون',
  'nav.orgs': 'المنظمات',
  'nav.badges': 'الشارات',
  'nav.places': 'الأماكن',
  'nav.random': 'صفحة عشوائية',
  'nav.appShort': 'التطبيق',
  'nav.app': 'افتح التطبيق',

  'locale.switch': 'تغيير اللغة إلى {language}',
  'locale.en': 'English',
  'locale.ar': 'العربية',

  'footer.builtBy': 'صُنع بواسطة',
  'footer.star': 'نجمة على GitHub',
  'footer.terms': 'الشروط',
  'footer.privacy': 'الخصوصية',
  'footer.supporters': 'الداعمون',
  'footer.changelog': 'سجل التغييرات',
  'footer.status': 'الحالة',
  'footer.waitlist': 'قائمة الانتظار',
  'footer.new': 'صفحة جديدة',

  'landing.hero.titleLead': 'اعثر على أي شخص',
  'landing.hero.titleIn': 'في',
  'landing.hero.titleAccent': 'web3',
  'landing.parts.heading': 'ماذا يوجد في صفحتك',
  'landing.claim.heading': 'خذ اسمك',

  'help.meta.title': 'مركز المساعدة — Giftro',
  'help.meta.titleQuery': 'المساعدة: {query} — Giftro',
  'help.heading': 'مركز المساعدة',
  'help.subtitle': 'ابدأ هنا · {count} مواضيع · ابحث في النص كله',
  'help.search.label': 'ابحث في المساعدة',
  'help.search.placeholder': 'اسم، سك، استعادة…',
  'help.search.submit': 'بحث',
  'help.results.all': '{count} مواضيع',
  'help.results.match': '{count} نتيجة عن “{query}”',
  'help.clear': 'مسح',
  'help.empty.before': 'لا شيء مطابق. جرّب عبارة أقصر، أو تصفح كل {count} مواضيع من',
  'help.empty.link': 'الفهرس',
  'help.empty.after': '.',
  'help.topic.back': 'مركز المساعدة',
  'help.topic.related': 'مواضيع ذات صلة',
}
