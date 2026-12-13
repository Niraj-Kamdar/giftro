/**
 * F-134: the age policy and the content rules, as shared constants.
 *
 * The prose lives in `docs/trust-and-safety.md` and on /privacy and /terms;
 * this file exists so the UI that has to state the rule (onboarding, the report
 * page) cannot paraphrase it differently from the policy the API enforces.
 */

import type { ReportReason } from './report'

export const MINIMUM_AGE = 13

/** The sentence onboarding shows under the final button. */
export const ONBOARDING_AGE_LINE = `You must be ${MINIMUM_AGE} or older to use Giftro.`

/** The report page's short version, next to the form. */
export const REPORT_AGE_LINE = `Giftro is for people ${MINIMUM_AGE} and older. If you are reporting someone who appears to be younger, say so in the note.`

export type ContentRule = {
  id: string
  rule: string
  /** Which report reason a reader should pick for it. */
  reportAs: ReportReason
}

/**
 * Deliberately short and absolute. Everything here is "not allowed at all",
 * not "moderated when convenient", because a rule that needs judgement is
 * already covered by harassment/abuse and a vague list would only weaken those.
 */
export const CONTENT_RULES: readonly ContentRule[] = [
  {
    id: 'AGE',
    rule: `Nobody under ${MINIMUM_AGE} may have a profile. If a profile looks like a child, report it and say why.`,
    reportAs: 'INAPPROPRIATE',
  },
  {
    id: 'IMPERSONATION',
    rule: 'Do not present yourself as another person, org or brand. Fan accounts must say so in the display name.',
    reportAs: 'IMPERSONATION',
  },
  {
    id: 'SEXUAL_CONTENT',
    rule: 'No sexual content, and nothing sexual involving minors.',
    reportAs: 'INAPPROPRIATE',
  },
  {
    id: 'HATE',
    rule: 'No hateful or dehumanising content, and no harassment of a person or a group.',
    reportAs: 'HARASSMENT',
  },
  {
    id: 'THREATS',
    rule: "No threats of violence, and no sharing somebody else's private information.",
    reportAs: 'ABUSE',
  },
  {
    id: 'SPAM',
    rule: 'No spam, scam links, or a profile made only to advertise something else.',
    reportAs: 'SPAM',
  },
] as const
