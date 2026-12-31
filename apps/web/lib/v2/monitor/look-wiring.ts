/**
 * What the monitoring looks (issue #641) run on in production, over the service-role client a caller
 * gives: functions.ts for the look functions and the manual look, sentinel-functions.ts for the daily
 * look. Built when a step runs, not when the serve route loads.
 */
import { randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { safeFetch } from '@crawlmouse/engine/v2/pipeline';
import { isCrawlPaused } from '../../crawl-pause';
import { inngest } from '../../inngest';
import { GLOBAL_LOOKS_PER_HOUR } from '../../limits';
import { checkRateLimit } from '../../rate-limit';
import { workerClientFromEnv } from '../../worker-client/client';
import { recordEvent, type LookEvent } from '../record/record-event';
import { monitoringEngine, webhooksAndDeployHooks } from '../sprint-flags';
import { onForAccount } from '../sprint-preview';
import type { DeployLookDeps } from './deploy-look';
import { supabaseLookStore } from './look-store';
import { pagesRequested, type ManualLookDeps } from './manual-look';
import type { LookGate, RobotsDeps } from './robots-functions';
import { supabaseSentinelStore } from './sentinel-store';
import type { DailyLookDeps } from './sentinel-work';
import { supabaseWatchedPages, type PagesDeps } from './watched-pages-look';

type Env = Readonly<Record<string, string | undefined>>;

const HOUR_MS = 60 * 60 * 1000;

/** Whether the engine is on for an account: for every one, or in preview for the lab accounts. */
export const engineOn = (env: Env, sb: SupabaseClient, accountId: string): Promise<boolean> =>
  onForAccount(monitoringEngine(env), env, sb, accountId);

const gate = (env: Env, sb: SupabaseClient): LookGate => ({
  on: (accountId) => engineOn(env, sb, accountId),
  paused: () => isCrawlPaused(env),
  now: Date.now,
});

const record = (sb: SupabaseClient) => (event: LookEvent) => recordEvent(sb, event);

/**
 * The hour's ceiling on robots.txt reads and manual looks over all sites. It fails closed: a count
 * that cannot be read refuses the look, as the ceiling on check starts does.
 */
const global = async (): Promise<boolean> =>
  (await checkRateLimit('global:looks:hour', GLOBAL_LOOKS_PER_HOUR, HOUR_MS, { failClosed: true }))
    .allowed;

export const robotsDeps = (env: Env, sb: SupabaseClient): RobotsDeps => ({
  ...gate(env, sb),
  sites: supabaseSentinelStore(sb),
  looks: supabaseLookStore(sb),
  record: record(sb),
  fetch: safeFetch,
  global,
  send: (events) => inngest.send(events),
});

export const pagesDeps = (env: Env, sb: SupabaseClient): PagesDeps => ({
  ...gate(env, sb),
  sites: supabaseSentinelStore(sb),
  looks: supabaseLookStore(sb),
  pages: supabaseWatchedPages(sb),
  record: record(sb),
  worker: () => workerClientFromEnv(env),
  // 32 characters of [A-Za-z0-9_-], which the worker's nonce rule takes.
  nonce: () => randomBytes(24).toString('base64url'),
  fetch: safeFetch,
});

export const manualLookDepsOver = (env: Env, sb: SupabaseClient): ManualLookDeps => ({
  ...gate(env, sb),
  sites: supabaseSentinelStore(sb),
  looks: supabaseLookStore(sb),
  pages: supabaseWatchedPages(sb),
  record: record(sb),
  fetch: safeFetch,
  global,
  send: (event) => inngest.send(event),
});

/** The deploy look's (issue #763), for an account both its switch and the engine are on for. */
export const deployLookDeps = (env: Env, sb: SupabaseClient): DeployLookDeps => ({
  ...manualLookDepsOver(env, sb),
  looks: supabaseLookStore(sb),
  on: async (accountId) =>
    (await onForAccount(webhooksAndDeployHooks(env), env, sb, accountId)) &&
    (await engineOn(env, sb, accountId)),
});

/** The daily look's storing; undefined, so nothing of it runs, while the engine is off. */
export function dailyLookDeps(env: Env, sb: SupabaseClient): DailyLookDeps | undefined {
  if (monitoringEngine(env) === 'off') return undefined;
  const pages = supabaseWatchedPages(sb);
  return {
    on: (accountId) => engineOn(env, sb, accountId),
    store: supabaseLookStore(sb),
    record: record(sb),
    async watchedPages(siteId, lookId) {
      if ((await pages.enabled(siteId)).length === 0) return;
      await inngest.send(pagesRequested(siteId, lookId));
    },
  };
}
