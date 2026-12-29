/**
 * The daily look's pure half (issue #641): whether its crawler tests read anything, and the events they
 * come to. sentinel-work.ts stores both.
 *
 * A crawler moved when its verdict on a template changed class or its text there went (`movements`).
 * The control and the canary are ours, so what they met is no crawler's change; neither is a
 * verdict that says our own requests were turned away or slowed down (`OURS`).
 */
import type { Verdict } from '@crawlmouse/types/v2';
import { evidenceAt, quotedLines, type LookEvent } from '../record/record-event';
import type { LookResult } from './look-store';
import { movements, verdictClass, type Look, type Movement } from './sentinel';

/** Verdicts about our requests rather than the site's rule for the crawler. */
export const OURS: ReadonlySet<Verdict> = new Set(['edge_blocks_automation', 'rate_limited']);

/** Statuses by which a site refuses a request. */
export const REFUSED_STATUS: ReadonlySet<number> = new Set([401, 403, 429]);

export type DailyTest = Look & { raw_status?: number | null };

const tellsOfCrawler = (t: Look): boolean =>
  t.identity_role === 'crawler' && !OURS.has(t.verdict) && verdictClass(t.verdict) !== 'unknown';

/**
 * Why the look read nothing of any crawler, or null when it read something: the refusal of our control
 * when there was one, else the server error it met, else that nothing answered.
 */
export function unreadLook(tests: readonly DailyTest[]): LookResult | null {
  if (tests.some(tellsOfCrawler)) return null;
  const refused = tests.find(
    (t) =>
      OURS.has(t.verdict) ||
      (t.identity_role === 'control' && REFUSED_STATUS.has(t.raw_status ?? 0)),
  );
  if (refused) {
    const { raw_status: status } = refused;
    return { outcome: 'refused', reason: status ? `http_${status}` : 'site_refused' };
  }
  const error = tests.find((t) => (t.raw_status ?? 0) >= 500);
  return { outcome: 'failed', reason: error ? `http_${error.raw_status}` : 'no_answer' };
}

const said = (m: Movement): string =>
  'to' in m
    ? `${verdictClass(m.from)} → ${verdictClass(m.to)}`
    : `${m.from_words} → ${m.to_words} words`;

/** What a movement went from and to, as one line each, naming its template. */
const lineBefore = (m: Movement): string =>
  `${m.template_key}: ${'to' in m ? verdictClass(m.from) : `${m.from_words} words`}`;
const lineAfter = (m: Movement): string =>
  `${m.template_key}: ${'to' in m ? verdictClass(m.to) : `${m.to_words} words`}`;

/** One event per crawler for its verdicts and one for its text, each naming the templates it moved on. */
export function dailyEvents(
  baseline: readonly Look[],
  now: readonly Look[],
): Omit<LookEvent, 'siteId' | 'lookId' | 'source' | 'detectedAt'>[] {
  const groups = new Map<string, Movement[]>();
  for (const m of movements(baseline, now)) {
    if (m.identity_role !== 'crawler' || m.ua === null || ('to' in m && OURS.has(m.to))) continue;
    const key = `${m.ua}\u0000${'to' in m ? 'crawler_access' : 'text_without_js'}`;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  return [...groups.values()].map((moved) => {
    const where = moved.map((m) => m.template_key).join(', ');
    return {
      subject: 'to' in moved[0]! ? 'crawler_access' : 'text_without_js',
      summary: `${moved[0]!.ua}: ${[...new Set(moved.map(said))].join('; ')}`,
      where,
      // One page per template is looked at.
      pagesAffected: moved.length,
      ua: moved[0]!.ua,
      cause: null,
      evidence: evidenceAt('simulated', where),
      before: quotedLines(moved.map(lineBefore)),
      after: quotedLines(moved.map(lineAfter)),
    };
  });
}
