/**
 * What a page says of a site's checks under way: which one the page is about, and its headline, line
 * and card. The server builds the page from it, and the browser says the same of the same record from
 * each later answer of `GET /api/sites/[id]/status`, so nothing here reads more than it is given.
 */
import type { Check } from '@crawlmouse/types/v2';
import { SITE_COPY } from '../copy/site';
import { dayDateTime, hourMinuteZoned } from '../format';

export type UnderWayStatus = 'queued' | 'running' | 'deferred';

const ORDER: readonly UnderWayStatus[] = ['running', 'queued', 'deferred'];

/**
 * A site's checks under way, the one its page is about first: one that runs, then one waiting to
 * start, then one postponed to a later time. Those in the same state keep the order given.
 */
export function inHeadOrder<T extends { status: string }>(checks: readonly T[]): T[] {
  const place = (c: T) => ORDER.indexOf(c.status as UnderWayStatus);
  return [...checks].sort((a, b) => place(a) - place(b));
}

/** Each of a site's checks under way in a table's words: a second one is called another. */
export function underWayWords(flights: readonly { status: UnderWayStatus }[]): string[] {
  return inHeadOrder(flights).map(
    (f, i) => `${i === 0 ? '' : 'another '}${SITE_COPY.underWay[f.status]}`,
  );
}

/** What the head of a site's page takes of its checks under way, besides where the first one is. */
export interface UnderWayBase {
  /** The check the head is about. */
  checkId: string;
  host: string;
  trigger: Check['trigger'];
  /** The number of the fix whose mark asked for the check. */
  fix: number | null;
  cadence: string | null;
  /** How long the last check took, "about 2 minutes". */
  about: string | null;
  zone: string;
  queuedAt: string;
  comparedWith: string;
  /** The site's other checks under way, in `inHeadOrder`. */
  others: { trigger: Check['trigger']; status: UnderWayStatus; until: string | null }[];
  /** The line's parts before and after the checks. */
  before: string[];
  after: string[];
}

export interface UnderWayHead {
  title: string;
  line: string;
  facts: { title: string; rows: { label: string; value: string; note: string | null }[] };
}

/** The head with the check in `status`; `until` is when a postponed one runs on its own. */
export function underWayHead(
  base: UnderWayBase,
  { status, until }: { status: UnderWayStatus; until: string | null },
): UnderWayHead {
  const R = SITE_COPY.running;
  const when = (ts: string | null) => (ts === null ? null : dayDateTime(ts, base.zone));
  const words = (c: UnderWayBase['others'][number]) =>
    SITE_COPY.underWayNamed(R.kind(c.trigger, base.cadence), c.status, when(c.until));
  const own =
    base.others.length > 0
      ? words({ trigger: base.trigger, status, until })
      : status === 'deferred' && until !== null
        ? SITE_COPY.postponedUntil(when(until)!)
        : SITE_COPY.underWay[status];
  const row = (label: string, value: string) => ({ label, value, note: null });
  const asked = base.trigger === 'manual' || base.trigger === 'fix_recheck';
  return {
    title:
      status === 'deferred'
        ? R.postponed(base.host, base.trigger, base.fix, base.cadence, when(until))
        : R.title(base.host, base.trigger, base.fix, base.cadence, base.about, status === 'queued'),
    line: [...base.before, own, ...base.others.map(words), ...base.after].join(' · '),
    facts: {
      title: R.whereItIs,
      rows: [
        row(asked ? R.askedFor : R.queued, hourMinuteZoned(base.queuedAt, base.zone)),
        row(R.now, R.status[status]),
        ...(status === 'deferred' && until !== null ? [row(R.runsOnItsOwn, when(until)!)] : []),
        row(R.comparedWith, base.comparedWith),
      ],
    },
  };
}
