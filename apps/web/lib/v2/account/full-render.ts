/**
 * Row 17's full renders on the account side (CTO notes 064, 065): whether one can run here, the day's
 * room for one, the month's count, and what the Without-JS page and the site page show.
 *
 * A full render is a check a Pro or Agency member asks for (POST /api/sites/[id]/checks with
 * `full_render`), rendering every graded page through the Readable group pick, up to 500 pages a run.
 * The plan allows `GATES[tier].fullRendersPerMonth` a UTC month (Pro 10, Agency 30); a run that fails
 * gives its one back. There is no limit per site per day beyond the re-check cap every manual check
 * has.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CheckSchema } from '@crawlmouse/types/v2';
import {
  capsFromEnv,
  clientFromEnv,
  FULL_RENDER_MAX_BROWSER_MS,
  isReadablePoint,
} from '@crawlmouse/engine/v2/pipeline';
import { featureShown } from '../../feature-switch';
import { effectiveTier, GATES } from '../../entitlement-v2';
import { readAccountClock } from '../pipeline/load-for';
import { checkGradeVersion } from '../readable-point';
import { fullRenderControl, type FullRenderControlView, type LastRender } from './full-render-view';

export {
  FULL_RENDER_COPY,
  fullRenderControl,
  type FullRenderControlView,
} from './full-render-view';

type Env = Readonly<Record<string, string | undefined>>;

/** A stored `without_js`, under the contract's own schema; the control reads two of its parts. */
const WithoutJsSchema = CheckSchema.shape.without_js;

/**
 * Whether a full render can run in this environment: the Readable-point switch on (PR A's group pick
 * and the build's admission of any graded page exist only there), Browser Run configured, both caps
 * set and the day's cap able to hold one full render, and `rendering` not hidden. `perDayMs` is the
 * day's cap, for the room check.
 */
export function fullRenderReadiness(env: Env): { ready: boolean; perDayMs: number } {
  const caps = capsFromEnv(env);
  const ready =
    isReadablePoint(checkGradeVersion(env)) &&
    clientFromEnv(env) !== null &&
    caps.perCheckMs > 0 &&
    caps.perDayMs >= FULL_RENDER_MAX_BROWSER_MS &&
    featureShown('rendering', env);
  return { ready, perDayMs: caps.perDayMs };
}

/** The start of the next UTC day, when the day's render budget starts again. */
export function nextUtcMidnight(nowMs: number): string {
  const d = new Date(nowMs);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString();
}

/**
 * Whether today's render budget still holds a whole full render (render_budget_days, migration
 * 20261123000001): what the day has committed, against its cap. A full render that starts with less
 * would stop at the day's cap with pages unmeasured, so it is not started; the page says when it can.
 */
export async function fullRenderDayRoom(
  admin: SupabaseClient,
  perDayMs: number,
  nowMs: number,
): Promise<boolean> {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const { data, error } = await admin
    .from('render_budget_days')
    .select('committed_ms')
    .eq('day', day)
    .maybeSingle();
  if (error) throw new Error(`render_budget_days failed: ${error.message}`);
  const committed = Number((data as { committed_ms?: number | string } | null)?.committed_ms ?? 0);
  return perDayMs - committed >= FULL_RENDER_MAX_BROWSER_MS;
}

/** Whether a check of the site is queued, running or waiting to resume: a full render waits for it. */
export async function siteCheckInProgress(admin: SupabaseClient, siteId: string): Promise<boolean> {
  const { data, error } = await admin
    .from('checks')
    .select('id')
    .eq('site_id', siteId)
    .in('status', ['queued', 'running', 'deferred'])
    .limit(1);
  if (error) throw new Error(`checks failed: ${error.message}`);
  return (data ?? []).length > 0;
}

/**
 * The render record of the site's last ended check (`checks.without_js`): its full render's summary
 * and what Readable measured. Null when the site has no ended check or it recorded neither; a record
 * that is not the stored shape is left out rather than shown.
 */
export async function lastRender(
  admin: SupabaseClient,
  siteId: string,
): Promise<LastRender | null> {
  const { data, error } = await admin
    .from('checks')
    .select('without_js')
    .eq('site_id', siteId)
    .in('status', ['finished', 'partial'])
    .order('finished_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`checks failed: ${error.message}`);
  const parsed = WithoutJsSchema.safeParse(
    (data as { without_js?: unknown } | null)?.without_js ?? null,
  );
  if (!parsed.success || parsed.data === null) return null;
  const { full_render, readable } = parsed.data;
  return {
    ...(full_render === undefined ? {} : { full_render }),
    ...(readable === undefined ? {} : { readable }),
  };
}

/** This UTC month's full renders taken by the account (`full_renders_used`). */
export async function fullRendersUsed(admin: SupabaseClient, accountId: string): Promise<number> {
  const { data, error } = await admin.rpc('full_renders_used', { p_account: accountId });
  if (error) throw new Error(`full_renders_used failed: ${error.message}`);
  return Number(data ?? 0);
}

/**
 * The control as the site page and the Without-JS page read it for one site of an account: the plan
 * from the account's entitlement clock, then (for a plan with full renders) the month's count, whether
 * a check of the site is in progress, whether full renders can run here, and today's room.
 */
export async function readFullRenderControl(
  admin: SupabaseClient,
  accountId: string,
  siteId: string,
  nowMs: number,
  env: Env = process.env,
): Promise<FullRenderControlView> {
  const tier = effectiveTier(await readAccountClock(admin, accountId), new Date(nowMs));
  const limit = GATES[tier].fullRendersPerMonth;
  if (limit <= 0)
    return fullRenderControl({
      limit,
      used: 0,
      ready: false,
      running: false,
      dayRoom: false,
      siteId,
    });
  const { ready, perDayMs } = fullRenderReadiness(env);
  const [used, running, dayRoom, last] = await Promise.all([
    fullRendersUsed(admin, accountId),
    siteCheckInProgress(admin, siteId),
    ready ? fullRenderDayRoom(admin, perDayMs, nowMs) : Promise.resolve(false),
    lastRender(admin, siteId),
  ]);
  return fullRenderControl({ limit, used, ready, running, dayRoom, siteId, last });
}
