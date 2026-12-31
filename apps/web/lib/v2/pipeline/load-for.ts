/**
 * `loadCheckFor` (CC-22b D3): what `/audit/[id]` and its sub-pages show for an id and a viewer.
 *
 * `readableCheck` decides whether the viewer may read the check at all (null is a 404). After it, in
 * this order: a check past its `expires_at` is `expired`, whatever its status (its `finishedAt` is
 * set for a finished or partial check, which is what the page calls crawled); a queued, running or
 * deferred one is `waiting`; a failed one is `failed` with its stored reason; a finished or partial
 * one is `ready`, with the dataset `loadCheck` reads, the site's checks queued at or before this one
 * (the views look other checks up by id and read `checks` as the site's history), the plan that
 * decides which fixes open, and the stored map drawing.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MapDrawing } from '@crawlmouse/engine/v2/pipeline';
import { isRefusalStop } from '@crawlmouse/types/v2';
import { z } from 'zod';
import { effectiveTier, GATES, type EntitlementClock } from '../../entitlement-v2';
import { placeInLine, readOpenChecks } from './big-line';
import { timeLimitRuledOut } from './cancel-cause';
import { gunzipJson } from './evidence';
import { homepageOf } from './request';
import { robotsMissOf } from './robots-miss';
import { answeredOf } from './statuses';
import { crawlerUpdated } from './redeploy';
import { ACCOUNT_CLOCK_COLUMNS, clockFromAccountRow } from './account-clock';
import { held, loadCheckParts, withSiteHistory, type EdgeRead } from './load';
import type { FixRead } from './load-fixes';
import { linksNotAllHeld } from '../view/segment/links-facts';

import {
  isExpired,
  readableCheck,
  type CheckAccess,
  type CheckRead,
  type FixPlan,
  type PublicCheckDeps,
  type Viewer,
} from './public';
import type { CheckDataset } from './types';

export { ACCOUNT_CLOCK_COLUMNS, clockFromAccountRow };

const PointSchema = z.strictObject({ x: z.number().finite(), y: z.number().finite() });
const MapDrawingSchema = z.strictObject({
  version: z.literal(1),
  nodes: z.array(
    z.strictObject({
      id: z.string().min(1),
      parent: z.string().min(1).nullable(),
      depth: z.number().int().nonnegative().nullable(),
      kind: z.enum(['page', 'orphan', 'js_only']),
      via: z.enum(['link', 'javascript']).nullable(),
    }),
  ),
  positions: z.record(z.string(), PointSchema),
});

/**
 * The stored drawing at `path`, or null: no path, an object that cannot be read or unzipped, JSON of
 * another shape, or a drawing that has a node with no position.
 */
export async function storedDrawing(
  evidence: PublicCheckDeps['evidence'],
  path: string | null,
): Promise<MapDrawing | null> {
  if (path === null) return null;
  try {
    const parsed = MapDrawingSchema.safeParse(gunzipJson(await evidence.get(path)));
    if (!parsed.success) return null;
    const drawing = parsed.data;
    return drawing.nodes.every((n) => Object.hasOwn(drawing.positions, n.id)) ? drawing : null;
  } catch {
    return null;
  }
}

/** What an account's tier opens of a check's fixes at `now`: Free the Free three, a paid tier each. */
export const fixPlanOf = (account: EntitlementClock, now: Date): FixPlan =>
  effectiveTier(account, now) === 'free' ? 'free' : 'pro';

/** The entitlement clock of `accountId`, from its `accounts` row. */
export async function readAccountClock(
  sb: SupabaseClient,
  accountId: string,
): Promise<EntitlementClock> {
  const { data, error } = await sb
    .from('accounts')
    .select(ACCOUNT_CLOCK_COLUMNS)
    .eq('id', accountId)
    .single();
  if (error || !data) throw new Error(`reading account clock: ${error?.code ?? 'none'}`);
  return clockFromAccountRow(data as Record<string, unknown>);
}

async function readyDataset(
  deps: Pick<PublicCheckDeps, 'read' | 'keepHeld'>,
  access: CheckAccess,
  edges: EdgeRead,
  fixes: FixRead,
  siteChecks: Promise<Record<string, unknown>[]>,
): Promise<{
  dataset: CheckDataset;
  packeted?: ReadonlySet<string>;
  linksUncounted: boolean;
}> {
  const { dataset, packeted } = await loadCheckParts(deps.read, access.checkId, edges, fixes, {
    ...access.rows,
    siteChecks,
  });
  keepHeldOnce(deps, dataset, access.checkId, edges);
  const own = dataset.checks.find((c) => c.id === access.checkId);
  return {
    dataset: withSiteHistory(dataset, access.checkId, await siteChecks),
    ...(packeted && { packeted }),
    linksUncounted: edges === 'overview' && (own?.coverage?.links_not_all_held ?? null) === null,
  };
}

/**
 * A check built before #259 has no `links_not_all_held`, so a page asking `into-errors` read every
 * edge of it (load.ts). With the whole graph in hand, its count is the page's own rule over it, and it
 * is kept for the check's next page (keep-held.ts, e1 note 036). Nothing else waits on it.
 */
function keepHeldOnce(
  deps: Pick<PublicCheckDeps, 'keepHeld'>,
  dataset: CheckDataset,
  checkId: string,
  edges: EdgeRead,
): void {
  if (edges !== 'into-errors' || !deps.keepHeld) return;
  const check = dataset.checks.find((c) => c.id === checkId);
  if (!check?.coverage || check.coverage.links_not_all_held !== null) return;
  const count = linksNotAllHeld(
    dataset.page_results.filter((p) => p.check_id === checkId),
    dataset.link_edges.filter((e) => e.check_id === checkId),
  ).length;
  deps.keepHeld(checkId, count);
}

/**
 * Whether a crawl batch of the check was stopped by the site's 429s: our own back-off, which the
 * batch's read summary keeps (`stopped_by`, steps/batches.ts). A row read before that was kept, or a
 * stop for challenged pages, is not one.
 */
function stoppedByBackoff(rows: readonly Readonly<Record<string, unknown>>[]): boolean {
  return rows.some((r) => {
    const summary = r.summary as { stopped_by?: unknown } | null;
    return r.kind === 'crawl' && isRefusalStop(summary?.stopped_by);
  });
}

/**
 * S-610: a check stored before `coverage.stopped.refused` was kept, whose last read crawl batch
 * recorded the six-429 stop, under its name or its old one: read as refused, as a new check is. That
 * record counted every URL asked for towards the page cap, and the batches posted after the stop asked
 * for the cap's worth, so `at_cap` is read again from the pages crawled; no time limit ended it.
 */
function withRefusal(
  dataset: CheckDataset,
  checkId: string,
  rows: readonly Readonly<Record<string, unknown>>[],
): CheckDataset {
  const last = rows
    .filter((r) => r.kind === 'crawl' && r.status === 'done')
    .sort((a, b) => Number(a.batch) - Number(b.batch))
    .at(-1);
  if (last === undefined || !stoppedByBackoff([last])) return dataset;
  return {
    ...dataset,
    checks: dataset.checks.map((c) => {
      const stopped = c.coverage?.stopped;
      if (c.id !== checkId || !c.coverage || !stopped?.site_stopped) return c;
      const at_cap = c.coverage.pages_crawled >= stopped.page_cap;
      return {
        ...c,
        coverage: {
          ...c.coverage,
          stopped: { ...stopped, at_cap, time_ran_out: false, refused: true as const },
        },
      };
    }),
  };
}

/**
 * `edges`: which link edges the page draws (pipeline/load.ts EdgeRead); every edge unless it says.
 * `fixes`: which fixes it shows (pipeline/load-fixes.ts FixRead); every fix unless it says.
 */
export async function loadCheckFor(
  deps: PublicCheckDeps,
  id: string,
  viewer: Viewer,
  edges: EdgeRead = 'all',
  fixes: FixRead = 'all',
): Promise<CheckRead | null> {
  const access = await readableCheck(deps, id, viewer);
  if (access === null) return null;
  const { checkId, host } = access;
  const kept = access.accountId !== null;

  if (isExpired(access, deps.now())) {
    return {
      state: 'expired',
      checkId,
      host,
      expiredAt: access.expiresAt!,
      // When it was graded. A failed check's row has a finish time too: the time it stopped.
      finishedAt:
        access.status === 'finished' || access.status === 'partial' ? access.finishedAt : null,
    };
  }
  const { status } = access;
  if (status === 'queued' || status === 'running' || status === 'deferred') {
    // Only a kept site's check can be a big one (page-cap.ts), and only a queued one is in line.
    const open = status === 'queued' && kept ? await readOpenChecks(deps.read) : [];
    const place = open.some((c) => c.id === checkId && c.big)
      ? placeInLine(open, checkId, deps.now())
      : null;
    return {
      state: 'waiting',
      checkId,
      host,
      status,
      queuedAt: access.queuedAt,
      startedAt: access.startedAt,
      progress: access.progress,
      deferredUntil: access.deferredUntil,
      kept,
      ...(place !== null && { place }),
    };
  }
  if (status === 'failed') {
    // A stored word that is not one of the pipeline's reasons is shown as its catch-all.
    const reason = access.failureReason ?? 'internal';
    // A check that read nothing: what its crawl batches kept of why says what happened.
    const rows =
      reason === 'nothing_read' || reason === 'site_unreachable'
        ? await deps.read.rows('crawl_batches', 'check_id', [checkId])
        : [];
    return {
      state: 'failed',
      checkId,
      host,
      failedAt: access.finishedAt ?? access.queuedAt,
      reason,
      kept,
      backoff: reason === 'nothing_read' && stoppedByBackoff(rows),
      robots: robotsMissOf(rows, new URL(homepageOf(host)).origin),
      answered: reason === 'nothing_read' ? answeredOf(rows) : [],
      ...(reason === 'canceled' &&
        timeLimitRuledOut(access.startedAt, access.finishedAt) && { cancelled: true as const }),
    };
  }
  // The viewer may read this check and it is graded, so what its page shows is read together. Each
  // read is held: when several fail, the site's checks and the plan are the first to be thrown, then
  // the check's own rows, then its batches.
  const siteChecks = held(deps.read.rows('checks', 'site_id', [access.siteId]));
  const tierRead = held(
    access.accountId === null ? Promise.resolve('free' as const) : deps.planOf(access.accountId),
  );
  const ready = held(readyDataset(deps, access, edges, fixes, siteChecks));
  const drawing = storedDrawing(deps.evidence, access.mapPath);
  // A check that met a crawler update during its pause ends partial (its crawl or crawler tests
  // unfinished), as does one its site refused, so only a partial check's batch rows are read for them.
  const batches = held(
    status === 'partial'
      ? deps.read.rows('crawl_batches', 'check_id', [checkId])
      : Promise.resolve([]),
  );
  const [tier] = await Promise.all([tierRead, siteChecks]);
  const [{ dataset, packeted, linksUncounted }, map] = await Promise.all([ready, drawing]);
  const rows = await batches;
  const plan = tier === 'free' ? 'free' : 'pro';
  const competitors = GATES[tier].competitorsPerSite;
  const updated = crawlerUpdated(rows);
  return {
    state: 'ready',
    checkId,
    host,
    kept,
    plan,
    competitors,
    dataset: withRefusal(dataset, checkId, rows),
    map,
    ...(packeted && { packeted }),
    ...(linksUncounted && { linksUncounted: true as const }),
    ...(updated && { crawlerUpdated: true as const }),
  };
}
