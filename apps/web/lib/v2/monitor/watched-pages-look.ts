/**
 * The watched pages' look (issue #641), which `crawlmouse.look.pages` (inngest/looks.ts) runs for a daily
 * look, a manual one and a deploy one: the site's enabled `watched_pages`, read as the browser control and as
 * each crawler in one worker access batch, and compared with each page's `last_state`.
 *
 * A page is compared on its status code, its word count and each crawler's outcome. A side that was not
 * measured is not compared, and the page keeps what was last known of it. A page that timed out,
 * answered 5xx or refused our own request is a failed or refused read: no change is written for it.
 *
 * A page answered 404 or 410 at an address that has never answered 2xx for us may be served at its other
 * spelling (issue #808, ./page-spelling.ts): `pagesResult` stores what it read and names those pages,
 * `pagesSpellings` asks each one's other spelling once, `pagesPostAgain` posts those that answered as
 * the look's second batch, so their crawlers are tested, and `pagesFinish` stores each at the address
 * that answered. The look is settled there and not before.
 *
 * `last_content_hash` is not used: it is for skipping the parse of a page that did not change, and the
 * worker, which counts the words, answers no hash.
 */
import { canonicalizeUrl, stableId, type safeFetch } from '@crawlmouse/engine/v2/pipeline';
import { IdentityRoleSchema, VerdictSchema } from '@crawlmouse/types/v2';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { batchIdOf, WorkerError, type WorkerClient } from '../../worker-client/types';
import { evidenceAt, quotedLines, type LookEvent } from '../record/record-event';
import { OURS, REFUSED_STATUS } from './daily-look';
import type { CrawlerAccess, LookResult, LookStore } from './look-store';
import {
  answeredBefore,
  askPage,
  endsInSlash,
  isGone,
  isServed,
  otherSpelling,
  spelled,
  type KnownPage,
} from './page-spelling';
import { lookable, type LookGate } from './robots-functions';
import { verdictClass } from './sentinel';
import { crawlerAccess, withMeasured, worstOf, type SentinelStore } from './sentinel-work';

/** Pages one batch may hold (the worker's MAX_URLS_PER_BATCH); the database caps a site below it. */
const PAGES_PER_BATCH = 50;
/** Requests a page may take: the control, six crawlers and the canary, and a control asked again. */
const REQUESTS_PER_PAGE = 9;
const PAGES_MAX_BYTES = 64 * 1024 * 1024;
/** Under what inngest/looks.ts waits for the batch (`PAGES_POLLS_S`). */
export const PAGES_MAX_SECONDS = 240;

export const StateSchema = z.object({
  status: z.number().int().nullable(),
  words: z.number().int().min(0).nullable(),
  crawlers: z.record(z.string(), z.enum(['allowed', 'blocked', 'challenged', 'refused'])),
});
/** `watched_pages.last_state`. */
export type PageState = z.infer<typeof StateSchema>;

export interface WatchedPage {
  id: string;
  url: string;
  path: string;
  /** Null before the page's first read. */
  lastState: PageState | null;
}

export interface WatchedPagesStore {
  enabled(siteId: string): Promise<WatchedPage[]>;
  /** Stores what the page was read as and, when `url` is given, that it is read there from then on. */
  save(id: string, state: PageState, at: string, changed: boolean, url?: string): Promise<void>;
  /** The pages whose address has answered 2xx for us, by id. */
  answeredBefore(siteId: string, pages: readonly KnownPage[]): Promise<Set<string>>;
}

export function supabaseWatchedPages(sb: SupabaseClient): WatchedPagesStore {
  return {
    async enabled(siteId) {
      const { data, error } = await sb
        .from('watched_pages')
        .select('id, url, path, last_state')
        .eq('site_id', siteId)
        .eq('enabled', true)
        .order('path')
        .limit(PAGES_PER_BATCH);
      if (error) throw new Error(`watched pages: reading: ${error.code ?? 'error'}`);
      return (data ?? []).map((r) => ({
        id: r.id as string,
        url: r.url as string,
        path: r.path as string,
        lastState: StateSchema.safeParse(r.last_state).data ?? null,
      }));
    },

    answeredBefore: (siteId, pages) => answeredBefore(sb, siteId, pages),

    async save(id, state, at, changed, url) {
      const { error } = await sb
        .from('watched_pages')
        .update({
          ...(url === undefined ? {} : { url }),
          last_state: state,
          last_status: state.status,
          last_checked_at: at,
          ...(changed ? { last_changed_at: at } : {}),
        })
        .eq('id', id);
      if (error) throw new Error(`watched pages: saving: ${error.code ?? 'error'}`);
    },
  };
}

/** What is read of a batch's answer; the rest of it is not kept. */
const AnswerSchema = z.object({
  kind: z.literal('access'),
  access_tests: z.array(
    z.object({
      identity_role: IdentityRoleSchema,
      ua: z.string().nullable(),
      page_url: z.string(),
      verdict: VerdictSchema,
      raw_status: z.number().int().nullable(),
      word_count: z.number().int().min(0).nullable(),
    }),
  ),
});
export type PageTest = z.infer<typeof AnswerSchema>['access_tests'][number];

type Unread = Extract<LookResult, { reason: string }>;

/** What one page's tests say of it, or why they say nothing. */
export function readPage(tests: readonly PageTest[]): PageState | Unread {
  const control = tests.find((t) => t.identity_role === 'control');
  const status = control?.raw_status ?? null;
  if (control && status === null) return { outcome: 'failed', reason: 'no_answer' };
  if (status !== null && status >= 500) return { outcome: 'failed', reason: `http_${status}` };
  if ((control && OURS.has(control.verdict)) || REFUSED_STATUS.has(status ?? 0)) {
    return { outcome: 'refused', reason: `http_${status}` };
  }
  const crawlers: PageState['crawlers'] = {};
  for (const t of tests) {
    if (t.identity_role !== 'crawler' || t.ua === null) continue;
    // The site turning our requests away, not its answer to this crawler.
    if (OURS.has(t.verdict)) continue;
    const outcome = verdictClass(t.verdict);
    if (outcome !== 'unknown') crawlers[t.ua] = outcome;
  }
  if (!control && Object.keys(crawlers).length === 0) {
    return { outcome: 'failed', reason: 'not_read' };
  }
  const served = control?.verdict === 'allowed';
  return { status, words: served ? control.word_count : null, crawlers };
}

/** One field that differs between two states: `status`, `words` or a crawler's name. */
export interface PageMove {
  field: string;
  was: string | number;
  now: string | number;
}

/** What differs between two states; empty when nothing measured on both sides does. */
export function pageDiff(before: PageState, now: PageState): PageMove[] {
  const out: PageMove[] = [];
  if (before.status !== null && now.status !== null && before.status !== now.status) {
    out.push({ field: 'status', was: before.status, now: now.status });
  }
  if (before.words !== null && now.words !== null && before.words !== now.words) {
    out.push({ field: 'words', was: before.words, now: now.words });
  }
  for (const ua of Object.keys(now.crawlers).sort()) {
    const was = Object.hasOwn(before.crawlers, ua) ? before.crawlers[ua] : undefined;
    if (was !== undefined && was !== now.crawlers[ua]) {
      out.push({ field: ua, was, now: now.crawlers[ua]! });
    }
  }
  return out;
}

export interface PagesDeps extends LookGate {
  sites: Pick<SentinelStore, 'watchableSite'>;
  looks: Pick<LookStore, 'look' | 'settle'>;
  pages: WatchedPagesStore;
  record(event: LookEvent): Promise<boolean>;
  /** Null when no worker is configured. */
  worker(): WorkerClient | null;
  nonce(): string;
  fetch: typeof safeFetch;
}

/** What `pagesResult` leaves to `pagesFinish`, in a step's output: under inngest's 4 KB for 25 pages. */
export interface Waiting {
  changed: number;
  access: CrawlerAccess | null;
}
/** A page whose other spelling answered: whether that one ends in a slash, and its status. */
export interface Found {
  id: string;
  slash: boolean;
  status: number;
}
/** Other spellings asked at once, all of one site. */
const SPELLINGS_AT_ONCE = 3;

const ended = (changed: number): LookResult => ({ outcome: changed > 0 ? 'changed' : 'unchanged' });

/** The id a look's page batch is posted under, which no `checks` row holds. */
export const pagesCheckId = (lookId: string): string => stableId('pages_look', lookId);

/** The pages the worker takes for a site: on its host, each address once. */
export function postable(pages: readonly WatchedPage[], host: string): WatchedPage[] {
  const seen = new Set<string>();
  return pages.filter((p) => {
    if (!URL.canParse(p.url) || new URL(p.url).host !== host) return false;
    const key = canonicalizeUrl(p.url);
    return seen.has(key) ? false : (seen.add(key), true);
  });
}

export function pagesWork(deps: PagesDeps) {
  /**
   * Ends the look with what its pages said. A daily look's row is the crawler tests' to settle, so
   * its pages only add a change to it, and `access` is stored on the other two alone. It is stored
   * with what the look's robots.txt read declared, the worst of the two for each crawler.
   */
  const settle = async (
    lookId: string,
    result: LookResult,
    access: CrawlerAccess | null = null,
  ): Promise<void> => {
    const look = await deps.looks.look(lookId);
    const own = look?.kind === 'manual_look' || look?.kind === 'deploy_look';
    if (!own && result.outcome !== 'changed') return;
    const at = new Date(deps.now()).toISOString();
    const met = own && access ? withMeasured(look.access, access) : null;
    await deps.looks.settle(lookId, result, at, met, true);
  };

  /** Posts pages as the look's batch `batch`; its id, also where an earlier try posted it already. */
  const post = async (
    worker: WorkerClient,
    site: { id: string; host: string },
    lookId: string,
    batch: number,
    urls: readonly string[],
  ): Promise<string> => {
    const checkId = pagesCheckId(lookId);
    try {
      const posted = await worker.postBatch({
        kind: 'access',
        check_id: checkId,
        site_id: site.id,
        site_host: site.host,
        batch,
        nonce: deps.nonce(),
        budget: {
          max_requests: urls.length * REQUESTS_PER_PAGE + 10,
          max_bytes: PAGES_MAX_BYTES,
          max_seconds: PAGES_MAX_SECONDS,
        },
        pages: urls.map((url) => ({ url, template_key: '/watched' })),
      });
      return posted.batch_id;
    } catch (e) {
      // A retry after a lost answer: the batch is there to be read.
      if (e instanceof WorkerError && e.kind === 'batch_exists') return batchIdOf(checkId, batch);
      throw e;
    }
  };

  return {
    async pagesPost(
      siteId: string,
      lookId: string,
    ): Promise<{ skip: string } | { batchId: string }> {
      const stop = async (reason: string) => {
        await settle(lookId, { outcome: 'failed', reason });
        return { skip: reason };
      };
      if (deps.paused()) return stop('crawl_paused');
      const site = await deps.sites.watchableSite(siteId);
      if (site === null || !(await lookable(deps, site))) return stop('not_watched');
      const pages = postable(await deps.pages.enabled(siteId), site.host);
      if (pages.length === 0) return stop('no_pages');
      const worker = deps.worker();
      if (worker === null) return stop('no_worker');
      try {
        const urls = pages.map((p) => p.url);
        return { batchId: await post(worker, { id: siteId, host: site.host }, lookId, 0, urls) };
      } catch (e) {
        if (e instanceof WorkerError && (e.kind === 'busy' || e.kind === 'paused')) {
          return stop(`worker_${e.kind}`);
        }
        throw e;
      }
    },

    /**
     * The batch's answer, compared and stored. `last`: nothing will ask again. `waiting`: the look is
     * not settled, and `ids` are the pages whose other spelling is to be asked.
     */
    async pagesResult(
      siteId: string,
      lookId: string,
      batchId: string,
      last: boolean,
    ): Promise<
      | { status: 'running' | 'failed' }
      | { status: 'done'; changed: number }
      | ({ status: 'waiting'; ids: string[] } & Waiting)
    > {
      const fail = async (reason: string) => {
        await settle(lookId, { outcome: 'failed', reason });
        return { status: 'failed' as const };
      };
      const worker = deps.worker();
      if (worker === null) return fail('no_worker');
      const poll = await worker.pollBatch(batchId);
      if (poll.status === 'running') return last ? fail('timeout') : { status: 'running' };
      const answer = poll.status === 'done' ? AnswerSchema.safeParse(poll.result) : null;
      if (!answer?.success) return fail('worker_failed');
      const site = await deps.sites.watchableSite(siteId);
      const look = await deps.looks.look(lookId);
      if (site === null || look === null || look.siteId !== siteId) return fail('not_watched');

      const at = new Date(deps.now()).toISOString();
      let changed = 0;
      let read = 0;
      let unread: Unread | null = null;
      const told: PageTest[] = [];
      const gone: KnownPage[] = [];
      for (const page of postable(await deps.pages.enabled(siteId), site.host)) {
        const url = canonicalizeUrl(page.url);
        const tests = answer.data.access_tests.filter((t) => t.page_url === url);
        const now = readPage(tests);
        if ('outcome' in now) {
          unread ??= now;
          continue;
        }
        read += 1;
        told.push(...tests);
        const before = page.lastState;
        if (isGone(now.status) && otherSpelling(page.url) !== null) {
          gone.push({ ...page, status: before?.status ?? null });
        }
        const moved = before === null ? [] : pageDiff(before, now);
        if (moved.length > 0) {
          changed += 1;
          // Before the state is saved, so a retry finds the same difference and records it once.
          await deps.record({
            siteId,
            lookId,
            // `changes.source` names no manual look; the row's look_id does.
            source:
              look.kind === 'manual_look'
                ? null
                : look.kind === 'deploy_look'
                  ? 'deploy_look'
                  : 'daily_look',
            detectedAt: at,
            subject: 'page_state',
            summary: `${page.path}: ${moved.map((m) => `${m.field} ${m.was} → ${m.now}`).join('; ')}`,
            where: page.path,
            pagesAffected: 1,
            ua: null,
            cause: null,
            evidence: evidenceAt('simulated', page.path),
            before: quotedLines(moved.map((m) => `${m.field} ${m.was}`)),
            after: quotedLines(moved.map((m) => `${m.field} ${m.now}`)),
          });
        }
        await deps.pages.save(
          page.id,
          {
            status: now.status ?? before?.status ?? null,
            words: now.words ?? before?.words ?? null,
            crawlers: { ...before?.crawlers, ...now.crawlers },
          },
          at,
          moved.length > 0,
        );
      }
      const access = crawlerAccess(told);
      if (gone.length > 0) {
        const answered = await deps.pages.answeredBefore(siteId, gone);
        const ids = gone.filter((p) => !answered.has(p.id)).map((p) => p.id);
        if (ids.length > 0) return { status: 'waiting', ids, changed, access };
      }
      await settle(
        lookId,
        read > 0 ? ended(changed) : (unread ?? { outcome: 'failed', reason: 'no_pages' }),
        access,
      );
      return { status: 'done', changed };
    },

    /** Asks the other spelling of each page named, once; those that answered 2xx on the site's host. */
    async pagesSpellings(siteId: string, ids: readonly string[]): Promise<{ found: Found[] }> {
      const site = deps.paused() ? null : await deps.sites.watchableSite(siteId);
      if (site === null) return { found: [] };
      const pages = postable(await deps.pages.enabled(siteId), site.host).filter((p) =>
        ids.includes(p.id),
      );
      const found: Found[] = [];
      for (let i = 0; i < pages.length; i += SPELLINGS_AT_ONCE) {
        const asked = pages.slice(i, i + SPELLINGS_AT_ONCE).map(async ({ id, url }) => {
          const other = otherSpelling(url);
          const status = other === null ? null : await askPage(deps.fetch, other);
          return other !== null && status !== null && isServed(status)
            ? [{ id, slash: endsInSlash(other), status }]
            : [];
        });
        found.push(...(await Promise.all(asked)).flat());
      }
      return { found };
    },

    /**
     * Posts the spellings that answered as the look's second batch, for their crawlers' tests. Null
     * when the worker does not take it: the pages are then stored with what they answered alone.
     */
    async pagesPostAgain(
      siteId: string,
      lookId: string,
      found: readonly Found[],
    ): Promise<{ batchId: string | null }> {
      const worker = deps.paused() ? null : deps.worker();
      const site = await deps.sites.watchableSite(siteId);
      if (worker === null || site === null) return { batchId: null };
      const urls = postable(await deps.pages.enabled(siteId), site.host).flatMap((p) => {
        const at = found.find((f) => f.id === p.id);
        return at ? [spelled(p.url, at.slash)] : [];
      });
      if (urls.length === 0) return { batchId: null };
      try {
        return { batchId: await post(worker, { id: siteId, host: site.host }, lookId, 1, urls) };
      } catch (e) {
        if (e instanceof WorkerError) return { batchId: null };
        throw e;
      }
    },

    /**
     * Stores each page found at its other spelling, there, and settles the look. No change is written:
     * what the typed address answered is not an earlier state of this one. A page the second batch met
     * as not served keeps its typed address and the state already stored.
     */
    async pagesFinish(
      siteId: string,
      lookId: string,
      waiting: Waiting,
      found: readonly Found[],
      batchId: string | null,
      last: boolean,
    ): Promise<{ status: 'running' } | { status: 'done'; changed: number }> {
      const { changed, access } = waiting;
      const worker = batchId === null ? null : deps.worker();
      let tests: PageTest[] = [];
      if (worker !== null && batchId !== null) {
        const poll = await worker.pollBatch(batchId);
        if (poll.status === 'running' && !last) return { status: 'running' };
        const answer = poll.status === 'done' ? AnswerSchema.safeParse(poll.result) : null;
        tests = answer?.data?.access_tests ?? [];
      }
      const at = new Date(deps.now()).toISOString();
      const told: PageTest[] = [];
      for (const page of found.length > 0 ? await deps.pages.enabled(siteId) : []) {
        const here = found.find((f) => f.id === page.id);
        if (!here) continue;
        const url = spelled(page.url, here.slash);
        const own = tests.filter((t) => t.page_url === canonicalizeUrl(url));
        const now = readPage(own);
        const read = 'outcome' in now ? null : now;
        if (read !== null && read.status !== null && !isServed(read.status)) continue;
        if (read !== null) told.push(...own);
        const state = {
          status: read?.status ?? here.status,
          words: read?.words ?? null,
          crawlers: read?.crawlers ?? {},
        };
        await deps.pages.save(page.id, state, at, false, url);
      }
      await settle(lookId, ended(changed), worstOf(access, crawlerAccess(told)));
      return { status: 'done', changed };
    },
  };
}
