/**
 * The watched pages' look (issue #641), which `crawlmouse.look.pages` (inngest/looks.ts) runs for a daily
 * look, a manual one and a deploy one: the site's enabled `watched_pages`, read as the browser control and as
 * each crawler in one worker access batch, and compared with each page's `last_state`.
 *
 * A page is compared on its status code, its word count and each crawler's outcome. A side that was not
 * measured is not compared, and the page keeps what was last known of it. A page that timed out,
 * answered 5xx or refused our own request is a failed or refused read: no change is written for it.
 *
 * `last_content_hash` is not used: it is for skipping the parse of a page that did not change, and the
 * worker, which counts the words, answers no hash.
 */
import { canonicalizeUrl, stableId } from '@crawlmouse/engine/v2/pipeline';
import { IdentityRoleSchema, VerdictSchema } from '@crawlmouse/types/v2';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { batchIdOf, WorkerError, type WorkerClient } from '../../worker-client/types';
import { evidenceAt, quotedLines, type LookEvent } from '../record/record-event';
import { OURS, REFUSED_STATUS } from './daily-look';
import type { CrawlerAccess, LookResult, LookStore } from './look-store';
import { lookable, type LookGate } from './robots-functions';
import { verdictClass } from './sentinel';
import { crawlerAccess, type SentinelStore } from './sentinel-work';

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
  save(id: string, state: PageState, at: string, changed: boolean): Promise<void>;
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

    async save(id, state, at, changed) {
      const { error } = await sb
        .from('watched_pages')
        .update({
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
}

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
   * its pages only add a change to it. `access` is a manual look's alone, for the same reason.
   */
  const settle = async (
    lookId: string,
    result: LookResult,
    access: CrawlerAccess | null = null,
  ): Promise<void> => {
    const look = await deps.looks.look(lookId);
    const manual = look?.kind === 'manual_look';
    const own = manual || look?.kind === 'deploy_look';
    if (!own && result.outcome !== 'changed') return;
    const at = new Date(deps.now()).toISOString();
    await deps.looks.settle(lookId, result, at, manual ? access : null);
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
      const checkId = pagesCheckId(lookId);
      try {
        const posted = await worker.postBatch({
          kind: 'access',
          check_id: checkId,
          site_id: siteId,
          site_host: site.host,
          batch: 0,
          nonce: deps.nonce(),
          budget: {
            max_requests: pages.length * REQUESTS_PER_PAGE + 10,
            max_bytes: PAGES_MAX_BYTES,
            max_seconds: PAGES_MAX_SECONDS,
          },
          pages: pages.map((p) => ({ url: p.url, template_key: '/watched' })),
        });
        return { batchId: posted.batch_id };
      } catch (e) {
        if (!(e instanceof WorkerError)) throw e;
        // A retry after a lost answer: the batch is there to be read.
        if (e.kind === 'batch_exists') return { batchId: batchIdOf(checkId, 0) };
        if (e.kind === 'busy' || e.kind === 'paused') return stop(`worker_${e.kind}`);
        throw e;
      }
    },

    /** The batch's answer, compared and stored. `last`: nothing will ask again. */
    async pagesResult(
      siteId: string,
      lookId: string,
      batchId: string,
      last: boolean,
    ): Promise<{ status: 'running' | 'failed' } | { status: 'done'; changed: number }> {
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
      await settle(
        lookId,
        changed > 0
          ? { outcome: 'changed' }
          : read > 0
            ? { outcome: 'unchanged' }
            : (unread ?? { outcome: 'failed', reason: 'no_pages' }),
        crawlerAccess(told),
      );
      return { status: 'done', changed };
    },
  };
}
