/**
 * Where a fix's "Fixed, and proven" card is (Goal 1 row 22, note 012): the fix page of the check whose
 * re-check last verified it. The card is drawn only there, so the dashboard's change log, the audit
 * page's "What changed" door and the site page's Fixes section link to it with this one helper, and
 * with the card's own title as the link's words.
 */
import type { Check, CrawlerResult, Fix, FixEvent } from '@crawlmouse/types/v2';
import { instant } from '@crawlmouse/types/v2';
import { FIX_PROOF_COPY } from '../copy/fix-proof';
import { findCheck, type ViewDataset } from '../dataset-lookups';
import { dayTimeZoned } from '../format';
import { auditHrefs } from './audit-hrefs';

/** The link's words on every surface: the card's title. */
export const PROOF_LINK = FIX_PROOF_COPY.title;

/** How far back the site page lists proven fixes, besides those its latest check verified. */
export const PROOF_DAYS = 30;

export interface StandingProof {
  fixId: string;
  checkId: string;
  at: string;
}

const ms = (at: string) => Date.parse(at);

/**
 * The fix's standing proof at `asOf`: its last `verified` or `reopened` event at or before that
 * instant, when that event is `verified` (as the fix page reads it, `provenAt` in ./fix). A fix
 * reopened since holds no proof; ties keep the events' recorded order. With no `asOf`, every event
 * the dataset holds is read.
 */
export function standingProof(
  d: { fix_events: readonly FixEvent[] },
  fixId: string,
  asOf?: string,
): StandingProof | null {
  const end = asOf === undefined ? Infinity : ms(asOf);
  const last = d.fix_events
    .map((e, i) => ({ e, i }))
    .filter(
      ({ e }) =>
        e.fix_id === fixId && (e.kind === 'verified' || e.kind === 'reopened') && ms(e.at) <= end,
    )
    .sort((a, b) => ms(a.e.at) - ms(b.e.at) || a.i - b.i)
    .at(-1)?.e;
  return last?.kind === 'verified' ? { fixId, checkId: last.check_id, at: last.at } : null;
}

export const proofHref = (p: StandingProof): string => auditHrefs(p.checkId).fix(p.fixId);

// The card's gate and lines live here rather than in ./fix so the site page, which the dashboard
// imports, reaches them without ./fix's fixture reads (lib/v2/view/dashboard-imports.test.ts).
const isAi = (c: CrawlerResult) => c.group !== 'search_engine';

/**
 * The site's fixes that are resolved at `check`, in the order their standing verification came: a
 * fix whose last `verified` or `reopened` event by the check's finish is `verified`. A reopened fix
 * is live again and its page is open, so it holds no proof. Ties go to the lower fix number.
 */
export function provenAt(d: ViewDataset, check: Check): string[] {
  const end = instant(check.finished_at!);
  const standing = d.fixes
    .filter((x) => x.site_id === check.site_id)
    .map((x) => {
      const last = d.fix_events
        .filter((e) => e.fix_id === x.id && (e.kind === 'verified' || e.kind === 'reopened'))
        .filter((e) => instant(e.at) <= end)
        .sort((a, b) => instant(a.at) - instant(b.at))
        .at(-1);
      return last?.kind === 'verified' ? { fix: x, at: instant(last.at) } : null;
    })
    .filter((x) => x !== null);
  return standing.sort((a, b) => a.at - b.at || a.fix.number - b.fix.number).map((x) => x.fix.id);
}

/**
 * Whether a plan whose `fixProofs` gate is `allowed` shows this fix's proof on `check`'s fix page:
 * every one on a paid plan, else the site's first `allowed` proven there (`provenAt`). The site page
 * reads it too, so a list of proven fixes says no more than their cards do.
 */
export function proofShown(
  d: ViewDataset,
  check: Check,
  fixId: string,
  allowed: number | 'all',
): boolean {
  return allowed === 'all' || provenAt(d, check).slice(0, allowed).includes(fixId);
}

/** The card's lines, from the fix's stored values and its `verified` event (see `provenAt`), its time in `zone`. */
export function proofLines(
  d: ViewDataset,
  f: Omit<Fix, 'packet'>,
  verified: { check_id: string; at: string },
  zone = 'UTC',
): string[] {
  const lines = [FIX_PROOF_COPY.pages(f.affected_pages)];
  const stored = f.before_after.find((r) => r.measure === 'crawlers_reading_text');
  if (f.type === 'edge_rule_blocks_crawler' && stored && typeof stored.today === 'number') {
    const ai = findCheck(d, verified.check_id).crawlers.filter(isAi);
    lines.push(
      FIX_PROOF_COPY.crawlers(
        stored.today,
        ai.filter((c) => c.verdict === 'allowed').length,
        ai.length,
      ),
    );
  }
  lines.push(FIX_PROOF_COPY.rechecked(dayTimeZoned(verified.at, zone)));
  return lines;
}
