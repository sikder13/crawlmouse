/**
 * The incident engine's work (issue #678), which inngest/incidents.ts runs after a look, after a check
 * and when a confirm read is due (incident-wiring.ts).
 *
 * - `evaluate(trigger)`: reads what the look or the check left, ends the incidents whose condition is
 *   gone and stores the causes it sighted. An urgent one that would open is not stored: it is sent as one
 *   `incident.confirm.requested` event, due two minutes later, which holds the sighting.
 * - `confirm(data)`: that event's read. robots.txt is read here and decided at once. A page is posted
 *   to the worker, and `confirmResult` decides from the batch's answer.
 * - `recorded(siteId, checkId)`: the check's changes whose cause the engine has, which the old alerts
 *   leave out (alerts.ts). It writes nothing.
 *
 * `evaluate` and the confirm read name the incidents to deliver (`deliver`). A step that died after its
 * write is run again and names them again: an incident is delivered once however often it is named.
 *
 * Both switches are asked on entry and again before each write or event, `CRAWL_PAUSED` before each
 * read of a site. Sites are read through `safeFetch` and the worker, and never by another way.
 *
 * A confirm read that got no answer opens nothing and asks for no other. It is counted as a failed read
 * on the look that made the sighting. That row keeps the reason only when it is not already `changed`
 * or `unchanged`, so the reason is also in the answer here.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { canonicalizeUrl, stableId, type safeFetch } from '@crawlmouse/engine/v2/pipeline';
import { IdentityRoleSchema, VerdictSchema, type Change, type Verdict } from '@crawlmouse/types/v2';
import { z } from 'zod';
import { inngest } from '../../inngest';
import { batchIdOf, WorkerError, type WorkerClient } from '../../worker-client/types';
import { homepageOf } from '../pipeline/request';
import { instantFromDb } from '../pipeline/rows';
import { readEvents } from '../record/read-events';
import { incidentSwitches } from '../sprint-flags';
import { recordSighting, type ConfirmRead, type Sighting } from './confirm-read';
import { OURS } from './daily-look';
import type { Destination, Resolved } from './delivery-rules';
import type { FiveParts } from './five-parts';
import {
  blocksCrawler,
  changeBehind,
  closedByRobots,
  decide,
  hasCause,
  lostMostText,
  madeOne,
  type CheckFacts,
  type Condition,
  type Evidence,
  type WatchedState,
} from './incident-engine';
import type { Level } from './incidents';
import {
  incidentsOn,
  incidentStore,
  MAX_PAGE,
  type IncidentCursor,
  type IncidentGate,
  type IncidentStore,
  type StoredIncident,
} from './incidents-store';
import type { LookKind, LookResult, LookStore } from './look-store';
import { inLists } from './paged';
import { lookable, type LookGate, type RobotsDeps } from './robots-functions';
import { fetchRobots } from './robots-hourly';
import { pickPages } from './sentinel';
import { supabaseSentinelStore } from './sentinel-store';
import type { BaselineTest, SentinelStore, WatchableSite } from './sentinel-work';
import { readPage, StateSchema, type PagesDeps, type PageTest } from './watched-pages-look';
import { shownChanges } from './withheld-seo';

type Env = Readonly<Record<string, string | undefined>>;
type Row = Record<string, unknown>;

/** What a webhook's message is made from. The sender chooses what of it is sent (incident-webhook.ts). */
export interface WebhookPayload {
  incident: StoredIncident;
  /** The site's host. */
  host: string;
  /** How it was seen (`seenBy`); null when nothing says. */
  seen: string | null;
}

/** The webhook of one claimed delivery row. */
export interface WebhookTarget extends Destination {
  account_id: string;
  site_id: string;
  /** The row's id, the same on each retry of one message. */
  deliveryId: string;
  /** The `webhook_destinations` row it goes to. */
  webhookId: string;
}

/** How one attempt went, in short codes: no URL, secret or error text. */
export type WebhookResult =
  | { ok: true; httpStatus: number }
  | { ok: false; reason: string; errorCode: string; retry: boolean };

/** Where messages go and how a webhook is sent. The defaults find nobody and send nothing. */
export interface DeliveryPorts {
  /** `level` is the incident's, which a client's route may leave out; urgent when not given. */
  resolveDestinations(accountId: string, siteId: string, level?: Level): Promise<Resolved[]>;
  /** Makes one attempt. */
  sendWebhook(target: WebhookTarget, payload: WebhookPayload): Promise<WebhookResult>;
  /** Whether the account's webhooks are switched on; on when absent. */
  webhooksOn?(accountId: string): Promise<boolean>;
}
export const NO_DELIVERY: DeliveryPorts = {
  resolveDestinations: async () => [],
  sendWebhook: async () => ({
    ok: false,
    reason: 'webhook_not_connected',
    errorCode: 'webhook_not_connected',
    retry: false,
  }),
};

export interface ConfirmRequested {
  id: string;
  name: 'incident.confirm.requested';
  /** When Inngest is to run it, in milliseconds. */
  ts: number;
  data: {
    accountId: string;
    siteId: string;
    /** The look that made the sighting; null for a check. */
    lookId: string | null;
    sighting: Sighting & { cause: { level: 'urgent' } };
    condition: Condition;
    parts: FiveParts;
    /** `changes.source` of the change behind it: how it was seen. */
    source: string | null;
  };
}
export type ConfirmData = ConfirmRequested['data'];

/** What finished: a look, or a check as `check.finished` names it. */
export type Trigger =
  | {
      siteId: string;
      lookId: string;
      /**
       * How this read ended, as the look's own function answered it. An hourly row stays `changed` all
       * day, so without this a later hour's read of such a day is not taken as one that succeeded.
       */
      outcome?: LookResult['outcome'];
    }
  | { siteId: string; checkId: string };

export interface StoredLookRow {
  kind: LookKind;
  outcome: LookResult['outcome'] | null;
  finishedAt: string | null;
}

/** The reads and the one write the engine makes besides the stores', each for one site of the account. */
export interface EngineRows {
  look(siteId: string, lookId: string): Promise<StoredLookRow | null>;
  watched(siteId: string): Promise<WatchedState[]>;
  checks(siteId: string, ids: readonly string[]): Promise<Map<string, CheckFacts>>;
  /** Of these fixes, those the check found again after a check had verified them. */
  reopened(siteId: string, checkId: string, fixIds: readonly string[]): Promise<Set<string>>;
  /** The site's changes, newest first, less a refused crawl's grade (S-631). */
  history(siteId: string, now: Date): Promise<Change[]>;
  /** Counts a read that failed on the look it was a second read for. */
  failedRead(siteId: string, lookId: string, reason: string): Promise<void>;
}

export interface IncidentDeps extends LookGate {
  /** Whether both switches are on for anyone, asked before anything is read. */
  enabled(): boolean;
  sites: Pick<SentinelStore, 'watchableSite' | 'baseline' | 'testsOf'>;
  looks: Pick<LookStore, 'robotsLast'>;
  rows(accountId: string): EngineRows;
  store(accountId: string): IncidentStore;
  fetch: typeof safeFetch;
  global(): Promise<boolean>;
  worker(): WorkerClient | null;
  nonce(): string;
  send(event: ConfirmRequested): Promise<unknown>;
  delivery: DeliveryPorts;
}

/** An incident that opened or recovered, for the delivery (incident-delivery.ts). */
export interface ToDeliver {
  accountId: string;
  incidentId: string;
  state: 'opened' | 'recovered';
  /** `changes.source` of the change behind it; null when the change names none. */
  source: string | null;
}

type Skip = { skip: string };
export type Evaluated =
  | Skip
  | { opened: number; confirming: number; recovered: number; deliver: ToDeliver[] };
export type Confirmed =
  | Skip
  | { outcome: 'opened' | 'still_open'; deliver: ToDeliver[] }
  | { outcome: 'accepted' | 'not_confirmed' | 'too_early' }
  | { outcome: 'failed_look'; reason: string };

/** What a confirm read came to: an answer, or why there is none. */
type Read = { sees: boolean } | { unread: string };

const REQUESTS_PER_PAGE = 9;
const CONFIRM_MAX_BYTES = 64 * 1024 * 1024;
const CONFIRM_MAX_SECONDS = 120;
/** A recovery this recent is named again, for the step that stored it and died before it said so. */
const RECOVERED_AGAIN_MS = 60 * 60 * 1000;
/** Pages one confirm read asks for: a crawler blocked everywhere is judged on these. */
const CONFIRM_PAGES = 10;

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

const urlOf = (host: string, path: string) => canonicalizeUrl(new URL(path, homepageOf(host)).href);
const pathOf = (url: string) => {
  const { pathname, search } = new URL(url);
  return pathname + search;
};

/** The pages a confirm read asks for. */
const confirmPaths = (c: Condition): string[] =>
  c.kind === 'text' ? [c.path] : c.paths.filter((_, i) => i < CONFIRM_PAGES);

/** What the worker's tests say of the condition. */
export function readCondition(c: Condition, host: string, tests: readonly PageTest[]): Read {
  const pages = confirmPaths(c).map((path) => {
    const url = urlOf(host, path);
    return tests.filter((t) => t.page_url === url);
  });
  if (c.kind === 'text') {
    const page = readPage(pages[0]!);
    if ('outcome' in page) return { unread: page.reason };
    const words =
      c.ua === null ? page.words : pages[0]!.find((t) => t.ua === c.ua && !silent(t))?.word_count;
    return words == null ? { unread: 'not_read' } : { sees: lostMostText(c.words, words) };
  }
  let unread: string | null = null;
  for (const ua of c.uas) {
    const asked = pages.map((page) => page.find((t) => t.ua === ua));
    if (asked.some((t) => t && !silent(t) && blocksCrawler(t.verdict))) continue;
    const missed = asked.find((t) => !t || silent(t));
    if (missed === undefined && asked.every((t) => t !== undefined)) return { sees: false };
    const status = missed?.raw_status;
    unread ??= status != null && status >= 400 ? `http_${status}` : 'no_answer';
  }
  return unread === null ? { sees: true } : { unread };
}

/** A test that says nothing of its crawler: no answer, a 5xx, or our own requests turned away. */
function silent(t: PageTest): boolean {
  if (t.verdict === 'disallowed_by_robots') return false;
  if (t.verdict === 'not_measured' || OURS.has(t.verdict)) return true;
  return t.raw_status === null || t.raw_status >= 500;
}

export function incidentWork(deps: IncidentDeps) {
  const iso = () => new Date(deps.now()).toISOString();

  /** The site, when the engine may look at it now; else why not. */
  async function allowed(siteId: string): Promise<{ site: WatchableSite } | Skip> {
    if (!deps.enabled()) return { skip: 'off' };
    const site = await deps.sites.watchableSite(siteId);
    if (site === null || !(await lookable(deps, site))) return { skip: 'not_watched' };
    return { site };
  }

  async function everyIncident(store: Pick<IncidentStore, 'incidents'>, siteId: string) {
    const all: StoredIncident[] = [];
    let after: IncidentCursor | null = null;
    do {
      const page: Awaited<ReturnType<IncidentStore['incidents']>> = await store.incidents({
        siteIds: [siteId],
        limit: MAX_PAGE,
        ...(after ? { after } : {}),
      });
      all.push(...page.incidents);
      after = page.next;
    } while (after !== null);
    return all;
  }

  const wordsOf = (tests: readonly BaselineTest[]): CheckFacts['words'] =>
    tests.flatMap((t) =>
      t.word_count === null || t.identity_role === 'canary'
        ? []
        : [{ ua: t.ua, path: pathOf(t.page_url), words: t.word_count }],
    );

  async function evidenceOf(
    trigger: Trigger,
    site: WatchableSite,
    rows: EngineRows,
  ): Promise<Evidence | Skip> {
    const { siteId } = trigger;
    const lookId = 'lookId' in trigger ? trigger.lookId : null;
    const checkId = 'checkId' in trigger ? trigger.checkId : null;
    const look = lookId === null ? null : await rows.look(siteId, lookId);
    if (lookId !== null && look === null) return { skip: 'no_look' };

    const history = await rows.history(siteId, new Date(deps.now()));
    const own = history.filter((c) =>
      lookId === null ? c.check_id === checkId : c.look_id === lookId,
    );
    const outcome = ('outcome' in trigger ? trigger.outcome : undefined) ?? look?.outcome;
    const failed = look !== null && outcome !== 'changed' && outcome !== 'unchanged';
    // An hourly row's changes are its day's: a read that failed found none of them.
    if (failed && (own.length === 0 || look.kind === 'hourly_robots_day')) {
      return { skip: 'failed_look' };
    }

    const asked = history.filter((c) => c.subject === 'crawler_access' && c.ua !== null);
    const ids = [checkId, ...[...asked, ...own].flatMap((c) => [c.check_id, c.previous_check_id])];
    const checks = await rows.checks(siteId, [...new Set(ids.filter((id) => id != null))]);
    if (checkId !== null) {
      const now = checks.get(checkId);
      if (!now) return { skip: 'no_check' };
      const before = own.find((c) => c.previous_check_id !== null)?.previous_check_id;
      for (const id of [checkId, ...(before ? [before] : [])]) {
        const facts = checks.get(id);
        if (facts) checks.set(id, { ...facts, words: wordsOf(await deps.sites.testsOf(id)) });
      }
    }

    const watched = await rows.watched(siteId);
    const byTemplate = history.some((c) => c.source === 'daily_look' && c.subject !== 'page_state');
    const baseline = byTemplate ? await deps.sites.baseline(siteId) : null;
    const reopened = own.flatMap((c) => (c.kind === 'opened' && c.fix_id ? [c.fix_id] : []));
    // The row says when it was last read, and not whether that read answered, once it is `changed`.
    const told = 'outcome' in trigger && trigger.outcome !== undefined;
    const readNow =
      look?.kind === 'hourly_robots_day' &&
      !failed &&
      (told ||
        look.outcome === 'unchanged' ||
        own.some((c) => Date.parse(c.detected_at) === Date.parse(look.finishedAt ?? '')));
    const pages = watched.length > 0 ? watched : [{ path: '/', state: null, readAt: null }];
    return {
      siteId,
      history,
      own: new Set(own.map((c) => c.id)),
      pages,
      readsPages: !failed && (look?.kind === 'daily_look' || look?.kind === 'manual_look'),
      robots: {
        body: (await deps.looks.robotsLast(siteId))?.body ?? '',
        readAt: readNow ? look.finishedAt : null,
      },
      checks,
      checkId,
      templates: new Map(
        pickPages(baseline?.tests ?? []).map((p) => [p.template_key, pathOf(p.url)]),
      ),
      reopened:
        checkId === null || reopened.length === 0
          ? new Set()
          : await rows.reopened(siteId, checkId, reopened),
    };
  }

  return {
    async evaluate(trigger: Trigger): Promise<Evaluated> {
      const may = await allowed(trigger.siteId);
      if ('skip' in may) return may;
      const accountId = may.site.account.id as string;
      const evidence = await evidenceOf(trigger, may.site, deps.rows(accountId));
      if ('skip' in evidence) return evidence;
      const store = deps.store(accountId);
      const incidents = await everyIncident(store, trigger.siteId);
      const plan = decide(evidence, incidents);
      const deliver: ToDeliver[] = [];
      const ended = (i: StoredIncident) => {
        const source = changeBehind(i, evidence)?.source ?? null;
        deliver.push({ accountId, incidentId: i.id, state: 'recovered', source });
      };
      for (const i of incidents) {
        const lately = deps.now() - Date.parse(i.closed_at ?? '') < RECOVERED_AGAIN_MS;
        if (i.close_reason === 'recovered' && lately) ended(i);
      }

      let recovered = 0;
      for (const { id, at } of plan.recover) {
        const change = await store.recover(id, at);
        if (change.step !== 'changed') continue;
        recovered += 1;
        ended(change.incident);
      }
      for (const { id, at } of plan.supersede) await store.supersede(id, at);

      let opened = 0;
      let confirming = 0;
      for (const { cause, at, parts, condition, change } of plan.sight) {
        const source = change.source ?? null;
        const answer = await store.sighted(cause, at, parts);
        if (answer.step === 'off') return { skip: 'off' };
        if (answer.step === 'open') {
          opened += 1;
          deliver.push({ accountId, incidentId: answer.incident.id, state: 'opened', source });
        }
        if (answer.step !== 'confirm' || condition === null) continue;
        if (!(await deps.on(accountId))) return { skip: 'off' };
        const sighting = recordSighting(cause, confirmPaths(condition).join(' '), at);
        await deps.send({
          // The same sighting of the same read is one event, however often its step runs.
          id: `incident-confirm:${stableId('incident_confirm', trigger.siteId, cause.cause_key, at)}`,
          name: 'incident.confirm.requested',
          ts: Date.parse(sighting.confirm_at),
          data: {
            accountId,
            siteId: trigger.siteId,
            lookId: 'lookId' in trigger ? trigger.lookId : null,
            sighting: { ...sighting, cause: { ...cause, level: 'urgent' } },
            condition,
            parts,
            source,
          },
        });
        confirming += 1;
      }
      return { opened, confirming, recovered, deliver };
    },

    async recorded(siteId: string, checkId: string): Promise<Set<string>> {
      const has = new Set<string>();
      const may = await allowed(siteId);
      if ('skip' in may) return has;
      const accountId = may.site.account.id as string;
      const rows = deps.rows(accountId);
      const evidence = await evidenceOf({ siteId, checkId }, may.site, rows);
      if ('skip' in evidence) return has;
      const resolved: Change[] = [];
      for (const c of evidence.history) {
        if (!evidence.own.has(c.id)) continue;
        if (hasCause(c, evidence)) has.add(c.id);
        else if (c.kind === 'resolved' && c.fix_id !== null) resolved.push(c);
      }
      if (resolved.length === 0) return has;
      // A fix that ended is the engine's when what opened it made an incident.
      const incidents = await everyIncident(deps.store(accountId), siteId);
      for (const c of resolved) {
        const opened = evidence.history.find(
          (x) =>
            x.kind === 'opened' &&
            x.fix_id === c.fix_id &&
            Date.parse(x.detected_at) < Date.parse(c.detected_at),
        );
        if (!opened) continue;
        const then = await evidenceOf({ siteId, checkId: opened.check_id }, may.site, rows);
        if (!('skip' in then) && madeOne(opened, then, incidents)) has.add(c.id);
      }
      return has;
    },

    /** Takes the confirm read, or posts it to the worker: then `confirmResult` has the answer. */
    async confirm(data: ConfirmData): Promise<Confirmed | { batchId: string }> {
      const may = await mayConfirm(data);
      if ('skip' in may) return may;
      if (deps.now() < Date.parse(data.sighting.confirm_at)) return { outcome: 'too_early' };
      if (deps.paused()) return { skip: 'crawl_paused' };
      if (!(await deps.global())) return { skip: 'capacity' };
      const { host } = may.site;
      const { condition } = data;

      if (condition.kind === 'blocked' && condition.via === 'robots') {
        const answer = await fetchRobots(host, deps.fetch);
        if (!answer.read) return settle(data, { unread: answer.result.reason });
        const { body } = answer;
        const shut = (ua: string) => closedByRobots(body, ua, condition.paths).length > 0;
        return settle(data, { sees: condition.uas.every(shut) });
      }

      const worker = deps.worker();
      if (worker === null) return settle(data, { unread: 'no_worker' });
      const { cause, seen_at } = data.sighting;
      const id = stableId('incident_confirm', data.siteId, cause.cause_key, seen_at);
      const pages = confirmPaths(condition).map((path) => ({
        url: urlOf(host, path),
        template_key: '/watched',
      }));
      try {
        const posted = await worker.postBatch({
          kind: 'access',
          check_id: id,
          site_id: data.siteId,
          site_host: host,
          batch: 0,
          nonce: deps.nonce(),
          budget: {
            max_requests: pages.length * REQUESTS_PER_PAGE + 10,
            max_bytes: CONFIRM_MAX_BYTES,
            max_seconds: CONFIRM_MAX_SECONDS,
          },
          pages,
        });
        return { batchId: posted.batch_id };
      } catch (e) {
        if (!(e instanceof WorkerError)) throw e;
        if (e.kind === 'batch_exists') return { batchId: batchIdOf(id, 0) };
        if (e.kind === 'busy' || e.kind === 'paused') {
          return settle(data, { unread: `worker_${e.kind}` });
        }
        throw e;
      }
    },

    /** A posted read's answer. `last`: nothing will ask again. */
    async confirmResult(
      data: ConfirmData,
      batchId: string,
      last: boolean,
    ): Promise<Confirmed | { status: 'running' }> {
      const may = await mayConfirm(data);
      if ('skip' in may) return may;
      const worker = deps.worker();
      if (worker === null) return settle(data, { unread: 'no_worker' });
      const poll = await worker.pollBatch(batchId);
      if (poll.status === 'running') {
        return last ? settle(data, { unread: 'timeout' }) : { status: 'running' };
      }
      const answer = poll.status === 'done' ? AnswerSchema.safeParse(poll.result) : null;
      if (!answer?.success) return settle(data, { unread: 'worker_failed' });
      return settle(data, readCondition(data.condition, may.site.host, answer.data.access_tests));
    },
  };

  /** The site of a confirm event, while it is still the account's and still looked at. */
  async function mayConfirm(data: ConfirmData): Promise<{ site: WatchableSite } | Skip> {
    const may = await allowed(data.siteId);
    if ('skip' in may) return may;
    return may.site.account.id === data.accountId ? may : { skip: 'not_watched' };
  }

  async function settle(data: ConfirmData, read: Read): Promise<Confirmed> {
    const { accountId, siteId, lookId, sighting, parts, source } = data;
    const failed = 'unread' in read;
    // Whatever stopped it, a read with no answer is told to the state machine as one with no response.
    const taken: ConfirmRead = {
      at: iso(),
      timed_out: failed && read.unread === 'timeout',
      status: failed ? null : 200,
      sees_condition: !failed && read.sees,
    };
    const answer = await deps.store(accountId).confirmed(sighting, taken, parts);
    switch (answer.outcome) {
      case 'off':
      case 'not_found':
        return { skip: answer.outcome };
      case 'confirmed': {
        if (answer.answer.step === 'accepted') return { outcome: 'accepted' };
        const { step, incident } = answer.answer;
        return {
          outcome: step === 'open' ? 'opened' : step,
          deliver: [{ accountId, incidentId: incident.id, state: 'opened', source }],
        };
      }
      case 'failed_look': {
        const reason = failed ? read.unread : answer.reason;
        if (!(await deps.on(accountId))) return { skip: 'off' };
        if (lookId !== null) await deps.rows(accountId).failedRead(siteId, lookId, reason);
        return { outcome: 'failed_look', reason };
      }
      default:
        return { outcome: answer.outcome };
    }
  }
}

const check = (what: string, error: { code?: string } | null): void => {
  if (error) throw new Error(`incident engine: ${what}: ${error.code ?? 'error'}`);
};

const Verdicts = z.array(z.object({ ua: z.string(), verdict: VerdictSchema }).loose()).catch([]);

/** The most reads a look's row counts (`looks.read_count`). */
const MAX_READS = 48;

export function supabaseEngineRows(sb: SupabaseClient, accountId: string): EngineRows {
  return {
    async look(siteId, lookId) {
      const { data, error } = await sb
        .from('looks')
        .select('kind, outcome, finished_at')
        .eq('id', lookId)
        .eq('site_id', siteId)
        .maybeSingle();
      check('reading a look', error);
      if (!data) return null;
      const at = data.finished_at as string | null;
      return {
        kind: data.kind as LookKind,
        outcome: data.outcome as StoredLookRow['outcome'],
        finishedAt: at === null ? null : instantFromDb(at),
      };
    },

    async watched(siteId) {
      const { data, error } = await sb
        .from('watched_pages')
        .select('path, last_state, last_checked_at')
        .eq('site_id', siteId)
        .eq('account_id', accountId)
        .eq('enabled', true)
        .order('path')
        .limit(1000);
      check('reading watched pages', error);
      return ((data ?? []) as Row[]).map((r) => ({
        path: r.path as string,
        state: StateSchema.safeParse(r.last_state).data ?? null,
        readAt: r.last_checked_at === null ? null : instantFromDb(r.last_checked_at),
      }));
    },

    async checks(siteId, ids) {
      const out = new Map<string, CheckFacts>();
      for (const list of inLists(ids)) {
        const { data, error } = await sb
          .from('checks')
          .select('id, finished_at, crawlers')
          .eq('site_id', siteId)
          .in('id', list);
        check('reading checks', error);
        for (const r of (data ?? []) as Row[]) {
          if (r.finished_at === null) continue;
          out.set(r.id as string, {
            finishedAt: instantFromDb(r.finished_at),
            verdicts: Object.fromEntries(
              Verdicts.parse(r.crawlers).map((c): [string, Verdict] => [c.ua, c.verdict]),
            ),
            words: [],
          });
        }
      }
      return out;
    },

    async reopened(siteId, checkId, fixIds) {
      const out = new Set<string>();
      for (const list of inLists([...new Set(fixIds)])) {
        const fixes = await sb.from('site_fixes').select('id').eq('site_id', siteId).in('id', list);
        check('reading fixes', fixes.error);
        for (const { id } of (fixes.data ?? []) as { id: string }[]) {
          const events = await sb
            .from('fix_events')
            .select('kind, check_id')
            .eq('fix_id', id)
            .order('at')
            .order('id');
          check('reading fix events', events.error);
          const told = (events.data ?? []) as { kind: string; check_id: string | null }[];
          const again = (e: (typeof told)[number], i: number) =>
            e.kind === 'reopened' && e.check_id === checkId && told[i - 1]?.kind === 'verified';
          if (told.some(again)) out.add(id);
        }
      }
      return out;
    },

    async history(siteId, now) {
      return shownChanges(sb, await readEvents(sb, siteId, now));
    },

    async failedRead(siteId, lookId, reason) {
      const { data, error } = await sb
        .from('looks')
        .select('outcome, read_count, failed_count')
        .eq('id', lookId)
        .eq('site_id', siteId)
        .maybeSingle();
      check('reading a look', error);
      if (!data || (data.read_count as number) >= MAX_READS) return;
      const said = data.outcome === 'changed' || data.outcome === 'unchanged';
      // `finished_at` stays: the hourly read takes it for the hour it has read.
      const { error: failed } = await sb
        .from('looks')
        .update({
          read_count: (data.read_count as number) + 1,
          failed_count: (data.failed_count as number) + 1,
          ...(said ? {} : { outcome: 'failed', reason }),
        })
        .eq('id', lookId)
        .eq('site_id', siteId)
        .eq('read_count', data.read_count);
      check('counting a failed read', failed);
    },
  };
}

/**
 * look-wiring.ts's own, which a caller gives. That file reaches the rate limiter's service-role client,
 * and may be imported only by what a gated route runs: functions.ts gives it.
 */
export interface LookWiring {
  engineOn: IncidentGate['engineOn'];
  robotsDeps(env: Env, sb: SupabaseClient): RobotsDeps;
  pagesDeps(env: Env, sb: SupabaseClient): PagesDeps;
}

/** What the work runs on in production, over the service-role client a caller gives. */
export function incidentDeps(env: Env, sb: SupabaseClient, wiring: LookWiring): IncidentDeps {
  const gate = { env, engineOn: wiring.engineOn };
  const robots = wiring.robotsDeps(env, sb);
  const { worker, nonce } = wiring.pagesDeps(env, sb);
  return {
    enabled: () => incidentSwitches(env) !== 'off',
    on: (accountId) => incidentsOn(gate, sb, accountId),
    paused: robots.paused,
    now: robots.now,
    sites: supabaseSentinelStore(sb),
    looks: robots.looks,
    rows: (accountId) => supabaseEngineRows(sb, accountId),
    store: (accountId) => incidentStore(gate, sb, accountId),
    fetch: robots.fetch,
    global: robots.global,
    worker,
    nonce,
    send: (event) => inngest.send(event),
    delivery: NO_DELIVERY,
  };
}
