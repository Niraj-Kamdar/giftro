/**
 * F-097: the mint conversion funnel, as rows rather than as a hope.
 *
 * Four stages are observable on the way to a minted sheet -- quote, signed,
 * verified, success -- plus the failure that ends the attempt. The point of
 * recording them separately is that the interesting number is not "mints" but
 * where between them people stop: a quote that never becomes a signature is a
 * wallet problem, a signature that never verifies is an indexer problem, and a
 * verified mint that never records is ours.
 *
 * What is deliberately absent is as important as what is here: no wallet
 * address, no session, no IP, no user agent, no free text. `profile_id` is the
 * only identity, and it is the same public id the metadata URL carries. A
 * failure's `reason` is the fixed enum the server produced (NOT_FOUND,
 * RPC_UNAVAILABLE, ...), never an RPC's own message -- those can echo an
 * address back.
 *
 * Writes are best-effort by design: analytics must never be able to fail a
 * mint, so a D1 error is logged and swallowed by the callers.
 */

export const MINT_STAGES = ['QUOTE', 'SIGNED', 'VERIFIED', 'SUCCESS', 'FAILURE'] as const
export type MintStage = (typeof MINT_STAGES)[number]

export type MintEventInput = {
  stage: MintStage
  /** The profile this is about, when one is known. Never a wallet. */
  profileId?: string | null
  /** The Core asset, once the client has signed for one. */
  asset?: string | null
  /** A fixed server-side reason for a FAILURE. Ignored for other stages. */
  reason?: string | null
}

/** One hour: fine enough to see a spike, coarse enough that a refresh loop is one row. */
const QUOTE_BUCKET_MS = 60 * 60 * 1000

/**
 * The dedupe key, and therefore what "the same event" means.
 *
 * - Anything that names an asset is keyed by it: the asset is unique, so a
 *   retried POST, a second tab and a reload all collapse onto the row the first
 *   one wrote. A FAILURE also carries its reason, so "not indexed yet" and
 *   "wrong owner" on the same asset stay distinguishable.
 * - A QUOTE has no asset, so it is keyed by profile and hour. That makes the
 *   quote count "distinct people who asked, per hour" rather than "requests",
 *   which is the number a funnel actually wants -- a client re-quoting on a
 *   timer should not look like demand.
 */
export function mintEventDedupeKey(event: MintEventInput, at: Date): string {
  if (event.asset) {
    return event.stage === 'FAILURE'
      ? `${event.asset}:${event.reason ?? 'UNKNOWN'}`
      : event.asset
  }

  const bucket = Math.floor(at.getTime() / QUOTE_BUCKET_MS)
  return `${event.stage}:${event.profileId ?? 'anon'}:${bucket}`
}

/**
 * `INSERT OR IGNORE` against the unique index: returns whether this call was
 * the one that wrote the row, which is what makes the dedupe testable without
 * reading counts from three places.
 */
export async function recordMintEvent(
  db: D1Database,
  event: MintEventInput,
  at: Date = new Date(),
): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT OR IGNORE INTO mint_event
         (id, stage, profile_id, asset, reason, dedupe_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      event.stage,
      event.profileId ?? null,
      event.asset ?? null,
      event.stage === 'FAILURE' ? (event.reason ?? 'UNKNOWN') : null,
      mintEventDedupeKey(event, at),
      at.toISOString(),
    )
    .run()

  return (result.meta.changes ?? 0) > 0
}

/**
 * Recording must never be the reason a mint fails. The caller has already
 * decided the mint's outcome; this only notes it.
 */
export async function recordMintEventSafely(
  db: D1Database | null | undefined,
  event: MintEventInput,
  at: Date = new Date(),
): Promise<void> {
  if (!db) return
  try {
    await recordMintEvent(db, event, at)
  } catch (error) {
    console.warn('[mint] could not record conversion event', error)
  }
}

export type MintFunnel = {
  since: string
  /** Every stage, present even at zero, so a reader never has to guess at gaps. */
  stages: Record<MintStage, number>
  /** Failure reasons, most common first. */
  failures: { reason: string; count: number }[]
}

/**
 * The counts behind the funnel.
 *
 * `since` is an ISO timestamp so the same query works from a Worker (D1) and
 * from a test with a fixed clock. The stage list is filled in code rather than
 * by the query because SQL only returns stages that happened, and a funnel
 * with a missing row reads as "unknown" instead of "zero".
 */
export async function readMintFunnel(
  db: D1Database,
  since: string = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
): Promise<MintFunnel> {
  const [stagesResult, failuresResult] = await db.batch([
    db
      .prepare('SELECT stage, COUNT(*) AS count FROM mint_event WHERE created_at >= ? GROUP BY stage')
      .bind(since),
    db
      .prepare(
        `SELECT reason, COUNT(*) AS count FROM mint_event
          WHERE stage = 'FAILURE' AND created_at >= ? AND reason IS NOT NULL
          GROUP BY reason ORDER BY count DESC, reason LIMIT 20`,
      )
      .bind(since),
  ])

  const stages = Object.fromEntries(MINT_STAGES.map((stage) => [stage, 0])) as Record<
    MintStage,
    number
  >
  for (const row of stagesResult.results as { stage: MintStage; count: number }[]) {
    if (row.stage in stages) stages[row.stage] = row.count
  }

  const failures = (failuresResult.results as { reason: string; count: number }[]).map((row) => ({
    reason: row.reason,
    count: row.count,
  }))

  return { since, stages, failures }
}

/**
 * Rates between adjacent stages, as a display helper.
 *
 * `null` rather than 0 or 1 when the denominator is zero: "no quotes yet" is
 * not "0% conversion", and an admin page that prints 0% for it is lying in a
 * way that looks like a crisis. Also floored at zero, because a reconcile can
 * produce a success without a preceding signed event and a negative rate would
 * be worse than useless.
 */
export function funnelRates(funnel: MintFunnel): {
  signedFromQuote: number | null
  verifiedFromSigned: number | null
  successFromVerified: number | null
} {
  const rate = (numerator: number, denominator: number): number | null =>
    denominator === 0 ? null : Math.max(0, numerator / denominator)

  return {
    signedFromQuote: rate(funnel.stages.SIGNED, funnel.stages.QUOTE),
    verifiedFromSigned: rate(funnel.stages.VERIFIED, funnel.stages.SIGNED),
    successFromVerified: rate(funnel.stages.SUCCESS, funnel.stages.VERIFIED),
  }
}
