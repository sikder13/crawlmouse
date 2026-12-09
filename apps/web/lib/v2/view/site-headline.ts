/**
 * The site page's headline (d1 v2-site.html screens 1, 3 and 10): one sentence from the latest
 * check's own records, or the site's host when they hold nothing to say. Every word that names data
 * is read from a record: the crawler from the change's `ua`, "blocked" only where that crawler's
 * verdict at the check is a blocking one (FACTS I2), the fix from its reopening event.
 */
import type { Change, Check, Fix, FixEvent, Verdict } from '@crawlmouse/types/v2';
import { SITE_COPY } from '../copy/site';
import { calendarDays, dayDate, listOf, weekdayLong } from '../format';
import { isBlocked } from '../sentences';

export interface SiteHeadlineInput {
  host: string;
  result: Check;
  prev: Check | null;
  changes: readonly Change[];
  fixEvents: readonly FixEvent[];
  fixes: readonly Fix[];
  zone: string;
}

export interface SiteHeadline {
  title: string;
  /** The verdicts behind a "blocked" in the title, so the copy guard can check the word. */
  verdicts: Verdict[];
}

const blockingAt = (check: Check, ua: string): Verdict | null => {
  const verdict = check.crawlers.find((c) => c.ua === ua)?.verdict ?? null;
  return verdict !== null && isBlocked(verdict) ? verdict : null;
};

const ms = (ts: string) => Date.parse(ts);

/** The crawlers a site's bad crawler-access changes opened, in the order the records list them. */
function blockedUas(changes: readonly Change[], result: Check, at: (c: Change) => boolean) {
  const uas: string[] = [];
  for (const c of changes) {
    if (
      c.site_id === result.site_id &&
      c.kind === 'opened' &&
      c.subject === 'crawler_access' &&
      c.severity === 'bad' &&
      c.ua !== null &&
      at(c) &&
      blockingAt(result, c.ua) !== null &&
      !uas.includes(c.ua)
    ) {
      uas.push(c.ua);
    }
  }
  return uas;
}

export function siteHeadline(h: SiteHeadlineInput): SiteHeadline {
  const { result, prev, zone } = h;

  // Screen 3: a fix this check reopened.
  const reopened = h.fixEvents
    .filter((e) => e.kind === 'reopened' && e.check_id === result.id)
    .map((e) => h.fixes.find((f) => f.id === e.fix_id))
    .filter((f): f is Fix => f !== undefined)
    .sort((a, b) => a.number - b.number);
  if (reopened.length) {
    return { title: SITE_COPY.headlineReopened(reopened.map((f) => f.number)), verdicts: [] };
  }

  // Screen 1: crawlers this check found newly blocked.
  const fresh = blockedUas(h.changes, result, (c) => c.check_id === result.id);
  if (fresh.length) {
    const since =
      prev && calendarDays(prev.finished_at!, result.finished_at!, zone) < 7
        ? SITE_COPY.sinceWeekday(weekdayLong(prev.finished_at!, zone))
        : prev
          ? SITE_COPY.sinceDate(dayDate(prev.finished_at!, zone))
          : null;
    return {
      title: SITE_COPY.headlineBlocked(since, listOf(fresh), fresh.length, h.host),
      verdicts: fresh.map((ua) => blockingAt(result, ua)!),
    };
  }

  // Screen 10: crawlers an earlier check found blocked, still blocked at this one.
  const resolvedAfter = (ua: string, opened: Change) =>
    h.changes.some(
      (c) =>
        c.site_id === result.site_id &&
        c.kind === 'resolved' &&
        c.ua === ua &&
        ms(c.detected_at) > ms(opened.detected_at) &&
        ms(c.detected_at) <= ms(result.finished_at!),
    );
  const still = blockedUas(
    h.changes,
    result,
    (c) =>
      c.check_id !== result.id &&
      ms(c.detected_at) <= ms(result.finished_at!) &&
      !resolvedAfter(c.ua!, c),
  );
  if (still.length) {
    return {
      title: SITE_COPY.headlineStill(listOf(still), still.length, h.host),
      verdicts: still.map((ua) => blockingAt(result, ua)!),
    };
  }

  return { title: h.host, verdicts: [] };
}
