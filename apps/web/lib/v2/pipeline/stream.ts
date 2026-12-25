/**
 * The progress stream of a real check (CC-22b D5): the `ProgressEvent`s (lib/v2/progress.ts) that a
 * check's stored rows imply, and the cursor that says which of them a viewer has been sent.
 *
 * Sources. A crawl batch's stored result gives `page_fetched` and `page_linked`, and a `finding` for
 * each fix its pages already show (`earlyFindings`, the engine's build/early.ts); the check's row
 * gives `stage`, `counts` and `ended`. While a crawl batch runs, the worker's progress gives the same
 * `page_fetched` and `page_linked` early (`liveEvents`) and adds to `counts` (`withLiveCounts`). No
 * `pages_estimated`, `page_classified`, `crawler_verdict` or `graded` event is derived: nothing
 * stored while a check runs holds them. The findings are the crawl's early ones, not the fix list:
 * most fixes need the whole crawl, the crawler tests or the render, and are in the result alone.
 *
 * Order within one poll: each new batch's events (`batchEvents`), then the row's (`checkEvents`),
 * so the map has its pages before a `grading` stage could close it (progress.ts, `reduce`).
 *
 * The pipeline writes four phases to the stored progress as under way (steps/progress.ts,
 * `phaseOf`; steps/lifecycle.ts). The other two, `without_js` and `grading`, are closed here when
 * the check's status is `finished` or `partial`: the status says those steps ran. The stream does
 * not observe them start.
 */
import { gunzipSync } from 'node:zlib';
import { earlyFindings } from '@crawlmouse/engine/v2/pipeline';
import {
  BatchResultSchema,
  type Check,
  type CrawlBatchResult,
  type RobotsTxtState,
} from '@crawlmouse/types/v2';
import { PHASES, type ProgressEvent } from '../progress';
import type { StreamBatch, StreamSnapshot } from './stream-store';
import type { EvidenceStore } from './types';
import type { LivePage } from '../../worker-client/types';

/** What a viewer has been sent. It travels as the SSE `id:` and comes back as `Last-Event-ID`. */
export interface Cursor {
  /** The last crawl batch whose events were sent, or passed over; 0 before the first. */
  batch: number;
  /**
   * How far the stages have gone: `2 * i` when the phases before `PHASES[i]` are done and it has
   * not started, `2 * i + 1` when it is under way, `2 * PHASES.length` when each is done.
   */
  step: number;
  pages: number;
  links: number;
  /** The last event's `at_ms`. */
  at: number;
  ended: boolean;
  /** The wait for a free crawler the viewer was last sent (`since_ms`); null when none. */
  waitingSince: number | null;
}

export const START: Cursor = Object.freeze({
  batch: 0,
  step: 0,
  pages: 0,
  links: 0,
  at: 0,
  ended: false,
  waitingSince: null,
});

const ALL_DONE = 2 * PHASES.length;
/**
 * As far as a check that has not ended is taken: `crawler_tests` done, whatever its stored steps
 * say (stream.test.ts, "a running check is not taken past the crawler tests").
 */
const OBSERVED = 2 * PHASES.indexOf('without_js');
/**
 * Format 2 adds the wait as its last field: 0 for none, `since_ms + 1` for a wait. Format 1, which
 * a viewer who connected before format 2 shipped may still send, is read as having sent no wait.
 */
const CURSOR =
  /^(?:1\.(\d{1,7})\.(\d{1,2})\.(\d{1,9})\.(\d{1,9})\.(\d{1,12})\.([01])|2\.(\d{1,7})\.(\d{1,2})\.(\d{1,9})\.(\d{1,9})\.(\d{1,12})\.([01])\.(\d{1,12}))$/;

export const formatCursor = (c: Cursor): string =>
  `2.${c.batch}.${c.step}.${c.pages}.${c.links}.${c.at}.${c.ended ? 1 : 0}.${
    c.waitingSince === null ? 0 : c.waitingSince + 1
  }`;

/** The cursor a `Last-Event-ID` names; null when it is not one `formatCursor` writes. */
export function parseCursor(text: string): Cursor | null {
  const m = CURSOR.exec(text);
  if (!m) return null;
  const v2 = m[7] !== undefined;
  const group = (i: number) => Number(m[v2 ? i + 6 : i]);
  const step = group(2);
  if (step > ALL_DONE) return null;
  const w = v2 ? Number(m[13]) : 0;
  return {
    batch: group(1),
    step,
    pages: group(3),
    links: group(4),
    at: group(5),
    ended: m[v2 ? 12 : 6] === '1',
    waitingSince: w === 0 ? null : w - 1,
  };
}

/** What the check's row says, as one poll reads it. */
export interface CheckFacts {
  status: Check['status'];
  /** The stored progress's steps; null unless the check is running. */
  steps: readonly { phase: string; state: string }[] | null;
  /** The pipeline's totals: the stored progress's, or for an ended check its batch rows' sums. */
  counts: { pages_crawled: number; links_found: number } | null;
  /** Milliseconds from the check's start to its end, or to this poll; 0 before it starts. */
  elapsedMs: number;
  /** When the check began waiting for a free crawler, in ms from its start; null when not. */
  waitingSinceMs: number | null;
  /** What discovery found, as the stored progress holds it; null before discovery or without it. */
  discovered: { robots_txt: RobotsTxtState | null; sitemap_urls: number | null } | null;
}

/** A crawl batch whose result is stored. `result` is null when it is passed over (see `readBatch`). */
export interface StoredBatch {
  batch: number;
  result: Pick<CrawlBatchResult, 'pages' | 'link_edges'> | null;
}

export interface Snapshot {
  check: CheckFacts;
  /** The check's start, in milliseconds since the epoch; null before it starts. */
  startedAtMs: number | null;
  /** The stored crawl batches after the cursor's, in batch order. */
  batches: readonly StoredBatch[];
}

export interface Emitted {
  events: ProgressEvent[];
  cursor: Cursor;
}

const isEnded = (status: Check['status']): status is 'finished' | 'partial' | 'failed' =>
  status === 'finished' || status === 'partial' || status === 'failed';

/** The check's crawl batches whose result is stored, in batch order. */
export const storedCrawlBatches = (s: Pick<StreamSnapshot, 'batches'>): StreamBatch[] =>
  s.batches.filter((b) => b.kind === 'crawl' && b.status === 'done' && b.resultPath !== null);

/**
 * A snapshot's row as `checkEvents` reads it, at `now` (milliseconds). The counts are the stored
 * progress's while the check runs; once it has ended and holds no progress, the sums of the counts
 * its read batches' rows hold, which are what the pipeline added up.
 */
export function factsOf(s: StreamSnapshot, now: number): CheckFacts {
  const started = s.startedAt === null ? null : Date.parse(s.startedAt);
  const until = s.finishedAt === null ? now : Date.parse(s.finishedAt);
  const read = s.batches.filter((b) => b.status === 'done');
  return {
    status: s.status,
    steps: s.progress?.steps ?? null,
    counts: s.progress
      ? { pages_crawled: s.progress.pages_crawled, links_found: s.progress.links_found }
      : read.length > 0
        ? {
            pages_crawled: read.reduce((n, b) => n + b.pages, 0),
            links_found: read.reduce((n, b) => n + b.links, 0),
          }
        : null,
    elapsedMs: started === null ? 0 : Math.max(0, until - started),
    waitingSinceMs: waitedFrom(s.progress?.waiting_since ?? null, started),
    discovered:
      s.progress && (s.progress.robots_txt !== null || s.progress.sitemap_urls !== null)
        ? { robots_txt: s.progress.robots_txt, sitemap_urls: s.progress.sitemap_urls }
        : null,
  };
}

/** The crawl batch the worker holds now: posted and not yet read. An access batch adds no page. */
export const runningCrawlBatch = (s: Pick<StreamSnapshot, 'status' | 'batches'>): number | null =>
  s.status === 'running'
    ? (s.batches.find((b) => b.kind === 'crawl' && b.status === 'posted')?.batch ?? null)
    : null;

/**
 * The row's totals plus what the running batch has read so far. The stored totals leave a batch out
 * until it is read, so the two do not overlap; `checkEvents` keeps the result from ever falling.
 */
export function withLiveCounts(
  facts: CheckFacts,
  live: { pages: number; links: number; homepageRead: boolean } | null,
): CheckFacts {
  if (live === null) return facts;
  // Stored progress calls the whole first batch "homepage": it ends when the homepage was read.
  const onHomepage = facts.steps?.some((s) => s.phase === 'homepage' && s.state === 'now');
  return {
    ...facts,
    steps:
      live.homepageRead && onHomepage
        ? facts.steps!.map((s) =>
            s.phase === 'homepage'
              ? { ...s, state: 'done' }
              : s.phase === 'crawl'
                ? { ...s, state: 'now' }
                : s,
          )
        : facts.steps,
    counts: {
      pages_crawled: (facts.counts?.pages_crawled ?? 0) + live.pages,
      links_found: (facts.counts?.links_found ?? 0) + live.links,
    },
  };
}

/**
 * The pages a running batch has finished, as the events its stored result will give: `page_fetched`,
 * then a `page_linked` for each page it links to first. The reducer replaces a crawl page's line when
 * its `page_fetched` repeats and ignores a later link to a page already placed, so these can be sent
 * again after a reconnect and when the batch is read.
 */
export function liveEvents(cursor: Cursor, pages: readonly LivePage[], elapsedMs: number): Emitted {
  const at = Math.max(cursor.at, Math.round(elapsedMs));
  const events: ProgressEvent[] = [];
  const linked = new Set<string>();
  for (const page of pages) {
    events.push({
      type: 'page_fetched',
      at_ms: at,
      url: page.url,
      identity: page.identity,
      purpose: 'crawl',
      status: page.status,
      ms: page.ms,
      links: page.links,
    });
    for (const edge of page.edges) {
      if (edge.from === edge.to || linked.has(edge.to)) continue;
      linked.add(edge.to);
      events.push({
        type: 'page_linked',
        at_ms: at,
        url: edge.to,
        from: edge.from,
        via: edge.js_only ? 'javascript' : 'link',
      });
    }
  }
  return events.length === 0 ? { events, cursor } : { events, cursor: { ...cursor, at } };
}

/**
 * Whether the viewer holds a higher count than the check can stand behind: a batch failed or was
 * posted again after its pages were shown. A count on screen cannot fall, so the stream tells the
 * screen to start over from the stored rows. While a batch runs and has not answered, what it has
 * read is unknown, so this says nothing. The stored total is the larger of the row's and the batch
 * rows', which are read a moment apart, so a write landing between them does not read as a fall.
 */
export function overshot(
  cursor: Pick<Cursor, 'pages' | 'links'>,
  s: Pick<StreamSnapshot, 'progress' | 'batches'>,
  runningBatch: number | null,
  live: { pages: number; links: number } | null,
): boolean {
  if (runningBatch !== null && live === null) return false;
  const read = s.batches.filter((b) => b.status === 'done');
  const pages = Math.max(
    s.progress?.pages_crawled ?? 0,
    read.reduce((n, b) => n + b.pages, 0),
  );
  const links = Math.max(
    s.progress?.links_found ?? 0,
    read.reduce((n, b) => n + b.links, 0),
  );
  return cursor.pages > pages + (live?.pages ?? 0) || cursor.links > links + (live?.links ?? 0);
}

/** A stored `waiting_since` as ms from the check's start; null without both, or unreadable. */
function waitedFrom(since: string | null, started: number | null): number | null {
  if (since === null || started === null) return null;
  const t = Date.parse(since);
  return Number.isFinite(t) ? Math.max(0, t - started) : null;
}

/**
 * Whether a cursor a client sent can be this check's: its batch is 0 or a stored crawl batch's
 * number, and it says `ended` only of a check that has ended.
 */
export function cursorFits(
  cursor: Cursor,
  status: Check['status'],
  storedCrawlBatches: readonly number[],
): boolean {
  if (cursor.ended && !isEnded(status)) return false;
  return cursor.batch === 0 || storedCrawlBatches.includes(cursor.batch);
}

type Page = CrawlBatchResult['pages'][number];

/**
 * A crawl row as `page_fetched`, whose status, time and link count are not nullable: `status` is
 * the row's `status_code`, `ms` its `timing.total_ms`, `links` its `links_out`, `identity` its
 * `identity_sent`. Null when the row holds no value for one of the three, or its links were not
 * read in full: `links_out` is then not the page's count (`links_read`, worker-batch.ts).
 */
function fetchedEvent(page: Page, at_ms: number): ProgressEvent | null {
  if (page.status_code === null || page.timing === null) return null;
  if (!page.links_read || page.links_out === null) return null;
  return {
    type: 'page_fetched',
    at_ms,
    url: page.url,
    identity: page.identity_sent,
    purpose: 'crawl',
    status: page.status_code,
    ms: page.timing.total_ms,
    links: page.links_out,
  };
}

/**
 * One stored crawl batch's events: a `page_fetched` for each fetched row that can fill one, in the
 * order the rows were fetched, each followed by a `page_linked` for the first link in this batch
 * to each page its links reach. A link from a page to itself is not sent. Then a `finding` for each
 * fix the batch shows by itself, stamped with its last page. The cursor moves to the batch whether or
 * not it gave an event.
 */
export function batchEvents(
  cursor: Cursor,
  batch: StoredBatch,
  startedAtMs: number | null,
): Emitted {
  const events: ProgressEvent[] = [];
  let at = cursor.at;
  if (batch.result !== null) {
    const { pages, link_edges } = batch.result;
    const linked = new Set<string>();
    const linksFrom = (from: string | null) => {
      for (const edge of link_edges) {
        if (from !== null && edge.from_url !== from) continue;
        if (edge.from_url === edge.to_url || linked.has(edge.to_url)) continue;
        linked.add(edge.to_url);
        events.push({
          type: 'page_linked',
          at_ms: at,
          url: edge.to_url,
          from: edge.from_url,
          via: edge.js_only ? 'javascript' : 'link',
        });
      }
    };
    const fetched = pages
      .filter((p) => p.outcome === 'fetched')
      .map((page) => ({ page, t: Date.parse(page.fetched_at) }))
      .sort((a, b) => a.t - b.t);
    for (const { page, t } of fetched) {
      if (startedAtMs !== null) at = Math.max(at, Math.round(t - startedAtMs));
      const event = fetchedEvent(page, at);
      if (event) events.push(event);
      linksFrom(page.url);
    }
    // Links found on a page with no fetched row of its own here (a redirect's landing page).
    linksFrom(null);
    for (const f of earlyFindings(batch.result)) events.push({ type: 'finding', at_ms: at, ...f });
  }
  return { events, cursor: { ...cursor, batch: batch.batch, at } };
}

/** How far the row says the stages have gone, in the cursor's `step` units. */
function stepOf(check: CheckFacts): number {
  if (check.status === 'finished' || check.status === 'partial') return ALL_DONE;
  const steps = check.steps ?? [];
  const now = PHASES.findIndex((p) => steps.some((s) => s.phase === p && s.state === 'now'));
  if (now !== -1) return Math.min(OBSERVED, 2 * now + 1);
  const open = PHASES.findIndex((p) => !steps.some((s) => s.phase === p && s.state === 'done'));
  return Math.min(OBSERVED, open === -1 ? ALL_DONE : 2 * open);
}

/**
 * The row's events after the cursor: the `now` and `done` stages between where the cursor is and
 * where the row is, in `PHASES` order (a poll can miss a phase); `counts` when a total has risen;
 * and `ended` for a check that has ended. A failed check's open steps are left open. Each is
 * stamped with the row's elapsed time, or the cursor's last when that is later.
 *
 * Call it once every stored batch after the cursor has been through `batchEvents`.
 */
export function checkEvents(cursor: Cursor, check: CheckFacts): Emitted {
  if (cursor.ended) {
    // A viewer who was sent the end is sent it again, alone, when they reconnect.
    return isEnded(check.status)
      ? { events: [{ type: 'ended', at_ms: cursor.at, status: check.status }], cursor }
      : { events: [], cursor };
  }
  const events: ProgressEvent[] = [];
  const at = Math.max(cursor.at, Math.round(check.elapsedMs));
  const step = Math.max(cursor.step, stepOf(check));
  for (let k = cursor.step + 1; k <= step; k++) {
    events.push(
      k % 2 === 1
        ? { type: 'stage', at_ms: at, phase: PHASES[(k - 1) / 2]!, state: 'now' }
        : { type: 'stage', at_ms: at, phase: PHASES[k / 2 - 1]!, state: 'done' },
    );
    // Discovery's findings go with the stage that ends it, which the cursor sends once.
    if (k === 2 && check.discovered) {
      events.push({ type: 'discovered', at_ms: at, ...check.discovered });
    }
  }
  const pages = Math.max(cursor.pages, check.counts?.pages_crawled ?? 0);
  const links = Math.max(cursor.links, check.counts?.links_found ?? 0);
  if (pages !== cursor.pages || links !== cursor.links) {
    events.push({ type: 'counts', at_ms: at, pages_crawled: pages, links_found: links });
  }
  const ended = isEnded(check.status) ? check.status : null;
  // A wait is sent when it begins and when it ends; an ended check is waiting for nothing.
  const since =
    ended || check.waitingSinceMs === null ? null : Math.min(Math.round(check.waitingSinceMs), at);
  const waitChanged = !ended && since !== cursor.waitingSince;
  if (waitChanged) events.push({ type: 'waiting', at_ms: at, since_ms: since });
  if (ended) events.push({ type: 'ended', at_ms: at, status: ended });
  if (events.length === 0) return { events, cursor };
  return {
    events,
    cursor: {
      ...cursor,
      step,
      pages,
      links,
      at,
      ended: ended !== null,
      waitingSince: ended ? null : since,
    },
  };
}

/** The events a snapshot implies after `cursor`, and the cursor once they are sent. */
export function nextEvents(cursor: Cursor, snapshot: Snapshot): Emitted {
  const events: ProgressEvent[] = [];
  let c = cursor;
  if (!c.ended) {
    for (const batch of snapshot.batches) {
      if (batch.batch <= c.batch) continue;
      const out = batchEvents(c, batch, snapshot.startedAtMs);
      events.push(...out.events);
      c = out.cursor;
    }
  }
  const out = checkEvents(c, snapshot.check);
  return { events: [...events, ...out.events], cursor: out.cursor };
}

/**
 * The most a stored batch result may be for the stream to read it, gzipped and inflated. Measured
 * at the 500-page cap in stream.budget.test.ts; a result over either is passed over, and the screen
 * says how many fetched pages its map does not show.
 */
export const BATCH_GZIP_BYTES = 4 * 1024 * 1024;
export const BATCH_RAW_BYTES = 16 * 1024 * 1024;

/**
 * A stored crawl batch result, read for the stream. Null, which the stream passes over, when the
 * object was read and is over a bound above, not gzipped JSON, not a contract `BatchResult`, or not
 * a crawl batch's.
 *
 * A `get` that fails is thrown, not answered null: the store throws the same way for a missing
 * object and for a request that failed (evidence.ts, `get`), and the caller decides how often to
 * try again (app/api/checks/[id]/stream/serve.ts, `readStored`).
 */
export async function readBatch(
  evidence: Pick<EvidenceStore, 'get'>,
  path: string,
): Promise<StoredBatch['result']> {
  const gzipped = await evidence.get(path);
  if (gzipped.byteLength > BATCH_GZIP_BYTES) return null;
  try {
    const raw = gunzipSync(gzipped, { maxOutputLength: BATCH_RAW_BYTES });
    const parsed = BatchResultSchema.safeParse(JSON.parse(raw.toString('utf8')));
    if (!parsed.success || parsed.data.kind !== 'crawl') return null;
    return { pages: parsed.data.pages, link_edges: parsed.data.link_edges };
  } catch {
    return null;
  }
}
