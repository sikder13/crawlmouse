/**
 * What a crawl batch recorded of a robots.txt it could not use, by origin: its `robots_unreachable`
 * finding's `why`, and the status the origin's robots.txt request answered (null when none came
 * back). Kept on the batch row's read summary (steps/batches.ts) so a check that read nothing can say
 * what happened (bombas, staging check 719094c5: 429, read as a challenge; webflow, cd710b21: no
 * status, `network`) instead of calling a site that refused us "unreachable".
 *
 * Not recorded, so not said: which of a DNS, connection or TLS failure a `network` was (the worker
 * classifies `dns_failed` apart from `network` and readRobots records both as `network`), and how long
 * the request took or how many bytes came back.
 */
import { RobotsWhySchema, type BatchResult } from '@crawlmouse/types/v2';
import { z } from 'zod';

/** The whys of a robots.txt that could not be used, as the batch finding carries them. */
export const ROBOTS_MISS_WHYS = [
  'challenged',
  'network',
  'timeout',
  'server_error',
  'redirect_status',
  'byte_budget',
] as const satisfies readonly z.infer<typeof RobotsWhySchema>[];
export type RobotsMissWhy = (typeof ROBOTS_MISS_WHYS)[number];

const MissSchema = z.strictObject({
  origin: z.string().min(1).max(2048),
  why: z.enum(ROBOTS_MISS_WHYS),
  status: z.int().min(100).max(599).nullable(),
});
/**
 * Not bounded here: the worker's batch contract does not bound a batch's robots findings either, and
 * the page reads one origin's entry, so a cut could drop the very one it reads (CTO note 068).
 */
export const RobotsMissesSchema = z.array(MissSchema);

/** The homepage origin's robots.txt, as its page reads it. */
export type RobotsMiss = Omit<z.infer<typeof MissSchema>, 'origin'>;

/** A crawl batch's robots_unreachable findings, each with the status its origin's robots.txt gave. */
export function robotsMissesOf(result: BatchResult): z.infer<typeof RobotsMissesSchema> {
  if (result.kind !== 'crawl') return [];
  const out: z.infer<typeof RobotsMissesSchema> = [];
  for (const f of result.findings) {
    if (f.kind !== 'robots_unreachable') continue;
    const evidence = result.robots.find((r) => r.origin === f.origin && r.state === 'unreachable');
    out.push({ origin: f.origin, why: f.why, status: evidence?.status ?? null });
  }
  return out;
}

/**
 * The homepage origin's robots.txt miss, from the check's crawl batch rows; null when no crawl batch
 * kept one for that origin, or a row's field does not parse.
 */
export function robotsMissOf(
  rows: readonly Readonly<Record<string, unknown>>[],
  homepageOrigin: string,
): RobotsMiss | null {
  for (const r of rows) {
    if (r.kind !== 'crawl') continue;
    const kept = (r.summary as { robots_unreachable?: unknown } | null)?.robots_unreachable;
    if (kept === undefined) continue;
    const parsed = RobotsMissesSchema.safeParse(kept);
    if (!parsed.success) continue;
    const miss = parsed.data.find((m) => m.origin === homepageOrigin);
    if (miss) return { why: miss.why, status: miss.status };
  }
  return null;
}
