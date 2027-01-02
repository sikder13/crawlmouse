/**
 * What a site's page says of its first check, from that check's own record at a moment: the page
 * reads it on the server, and the browser reads it again from each answer of
 * `GET /api/sites/[id]/status`, so the two say the same thing of the same record.
 */
import type { Check } from '@crawlmouse/types/v2';
import { SITE_COPY } from '../copy/site';
import { dayDate, dayDateTime, hourMinuteZoned } from '../format';
import { count } from '../words';
import { STEP_LABELS } from './step-labels';

/** The columns of a check that say where it is. */
export type CheckStanding = Pick<
  Check,
  'id' | 'status' | 'queued_at' | 'started_at' | 'finished_at' | 'deferred_until'
> & { progress: Pick<NonNullable<Check['progress']>, 'steps' | 'pages_crawled'> | null };

/** An answer of `GET /api/sites/[id]/status`: the site's check under way at `now`, or none. */
export interface SiteCheckStatus {
  now: string;
  check: CheckStanding | null;
}

/** What the first check's text takes besides the check: the account's zone, and the site's age. */
export interface FirstCheckBase {
  zone: string;
  siteAddedAt: string;
}

export type FirstCheckState = 'queued' | 'running' | 'deferred' | 'failed' | 'none';

export interface FirstCheckText {
  state: FirstCheckState;
  /** "Tue 10 Nov · First check running · 42 pages read so far". */
  line: string;
  /** Beside the head: where the check is, or what happened to it; null before any check. */
  facts: { title: string; rows: { label: string; value: string; note: string | null }[] } | null;
}

function stateAt(check: CheckStanding | null, now: string): FirstCheckState {
  const t = Date.parse(now);
  if (!check) return 'none';
  if (check.finished_at !== null && Date.parse(check.finished_at) <= t) return 'failed';
  if (check.status === 'deferred') return 'deferred';
  return check.started_at !== null && Date.parse(check.started_at) <= t ? 'running' : 'queued';
}

export function firstCheckText(
  { zone, siteAddedAt }: FirstCheckBase,
  { now, check }: SiteCheckStatus,
): FirstCheckText {
  const copy = SITE_COPY.firstCheck;
  const state = stateAt(check, now);
  const progress = state === 'running' ? check!.progress : null;
  const line = [
    dayDate(now, zone),
    state === 'deferred' ? copy.deferred(dayDateTime(check!.deferred_until!, zone)) : copy[state],
    progress ? copy.pagesRead(progress.pages_crawled, count(progress.pages_crawled)) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  if (!check) return { state, line, facts: null };

  const F = copy.facts;
  // A time on the day it is read says only its hour; on another day it says the day too.
  const when = (ts: string) =>
    dayDate(ts, zone) === dayDate(now, zone)
      ? hourMinuteZoned(ts, zone)
      : `${dayDate(ts, zone)} ${hourMinuteZoned(ts, zone)}`;
  const row = (label: string, value: string, note: string | null = null) => ({
    label,
    value,
    note,
  });
  const added = row(F.siteAdded, when(siteAddedAt));
  if (state === 'failed') {
    const read = check.progress?.pages_crawled;
    return {
      state,
      line,
      facts: {
        title: F.whatHappened,
        rows: [
          added,
          ...(read !== undefined ? [row(F.pagesRead, count(read))] : []),
          row(F.ended, F.endedValue(when(check.finished_at!))),
          row(F.grades, F.none, F.nothingGuessed),
        ],
      },
    };
  }
  return {
    state,
    line,
    facts: {
      title: SITE_COPY.running.whereItIs,
      rows: [
        added,
        ...(progress
          ? progress.steps.map((s) =>
              row(
                STEP_LABELS[s.phase][s.state === 'done' ? 'done' : 'ongoing'],
                s.state === 'now' && s.phase === 'crawl'
                  ? F.soFar(count(progress.pages_crawled))
                  : F.step[s.state],
              ),
            )
          : [
              row(F.queued, when(check.queued_at)),
              row(
                SITE_COPY.running.now,
                SITE_COPY.running.status[
                  state === 'deferred' ? 'deferred' : state === 'running' ? 'running' : 'queued'
                ],
              ),
              ...(state === 'deferred'
                ? [row(SITE_COPY.running.runsOnItsOwn, dayDateTime(check.deferred_until!, zone))]
                : []),
            ]),
      ],
    },
  };
}
