/**
 * The incidents (issue #703): five functions, registered while V2_MONITORING_ENGINE and
 * V2_INCIDENT_ALERTS are both on.
 *
 * `crawlmouse.incident.evaluate`, after each check (`check.finished`) and each look: `evaluate` stores
 * what opened and what recovered, and `deliver` asks for a message for each. A look has no event of its
 * own, so its end is Inngest's `inngest/function.finished` for the function that ran it (`endedLook`).
 *
 * `crawlmouse.incident.confirm`, on `incident.confirm.requested`: `due` waits for the read's time, and
 * `confirm` reads robots.txt or posts the pages to the worker, which `wait-{p}` / `result-{p}` poll
 * (`CONFIRM_POLLS_S`). An incident the read opened is asked a message for.
 *
 * `crawlmouse.incident.deliver`, on `incident.delivery.requested`: `deliver-{n}` sends what the incident
 * as stored has to say, and while a message is due again `again-{n}` sleeps until then.
 *
 * `crawlmouse.incident.digest-tick`, at 3 minutes past each hour: `now` fixes the time, and `due` sends
 * one `incident.digest.requested` per account due. `crawlmouse.incident.digest-send` sends one account's
 * digest; a run after one that failed sends only what was not sent.
 *
 * The work is injected (apps/web/lib/v2/monitor/incident-wiring.ts): this package does not import the
 * app.
 */
import { NonRetriableError } from 'inngest';
import { inngest } from './client';
import { sized } from './check';
import { PAGES_LOOK_FN_ID, ROBOTS_READ_FN_ID } from './looks';
import { SENTINEL_WATCH_FN_ID } from './sentinel';

export const INCIDENT_EVALUATE_FN_ID = 'crawlmouse.incident.evaluate';
export const INCIDENT_CONFIRM_FN_ID = 'crawlmouse.incident.confirm';
export const INCIDENT_DELIVER_FN_ID = 'crawlmouse.incident.deliver';
export const DIGEST_TICK_FN_ID = 'crawlmouse.incident.digest-tick';
export const DIGEST_SEND_FN_ID = 'crawlmouse.incident.digest-send';

/** Seconds slept before each read of a confirm batch: 2 min 40 s in all, past its 120 s budget. */
export const CONFIRM_POLLS_S: readonly number[] = [20, 20, 30, 30, 30, 30];
/**
 * Tries of one incident's messages. Each destination has five at most (`MAX_ATTEMPTS`), and those of
 * several destinations may fall due apart.
 */
export const DELIVER_ROUNDS = 12;
/** Five runs of the send step, as the weekly summary's (summary.ts). */
export const DIGEST_RETRIES = 4;
const AT_ONCE = 4;

/** A look as its function's end names it; a daily or hourly one is found by its site and day. */
export type EndedLook =
  | { siteId: string; look: 'robots'; hour: string; outcome: string }
  | { siteId: string; look: 'pages'; lookId: string }
  | { siteId: string; look: 'daily'; day: string };
export type Ended = EndedLook | { siteId: string; checkId: string };

/** An incident that opened or recovered. */
export interface ToDeliver {
  accountId: string;
  incidentId: string;
  state: 'opened' | 'recovered';
  source: string | null;
}

type Skip = { skip: string };
/** What a confirm read came to; `deliver` when it found an incident open. */
type Confirmed = Skip | { outcome: string; reason?: string; deliver?: ToDeliver[] };

export interface ConfirmData {
  accountId: string;
  siteId: string;
  sighting: { confirm_at: string };
}

export interface DigestDue {
  accountId: string;
  dueAt: string;
  week: string;
}

export interface IncidentSteps<C extends ConfirmData = ConfirmData> {
  evaluate(
    ended: Ended,
  ): Promise<
    Skip | { opened: number; confirming: number; recovered: number; deliver: ToDeliver[] }
  >;
  confirm(data: C): Promise<Confirmed | { batchId: string }>;
  confirmResult(
    data: C,
    batchId: string,
    last: boolean,
  ): Promise<Confirmed | { status: 'running' }>;
  deliver(
    accountId: string,
    incidentId: string,
    source: string | null,
  ): Promise<Skip | { sent: number; failed: number; suppressed: number; again: string | null }>;
  digestsDue(now: string): Promise<Skip | { requested: number }>;
  sendDigest(due: DigestDue): Promise<Skip | { sent: number; outcomes: string[] }>;
}

const synced = (id: string) => `${inngest.id}-${id}`;
const LOOK_FN_IDS = [ROBOTS_READ_FN_ID, PAGES_LOOK_FN_ID, SENTINEL_WATCH_FN_ID].map(synced);

const record = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/**
 * The look a look function's `inngest/function.finished` ended: its site and its hour, look or day from
 * the event that started it (`data.event`), and how a robots.txt read went from `data.result`. Null for
 * an hourly read that read nothing.
 *
 * The SDK's type leaves `data.event` out, as it does for the cancelled event (`cancelledCheckId`,
 * check.ts). A payload without it throws, so that looks which are never evaluated are reported.
 */
export function endedLook(data: unknown): EndedLook | null {
  const { function_id: fn, event, result } = record(data);
  const from = record(record(event).data);
  const text = (key: string): string => {
    const value = from[key];
    if (typeof value === 'string') return value;
    throw new NonRetriableError(`the end of ${String(fn)} names no ${key}`);
  };
  const siteId = text('siteId');
  if (fn === synced(PAGES_LOOK_FN_ID)) return { siteId, look: 'pages', lookId: text('lookId') };
  if (fn === synced(SENTINEL_WATCH_FN_ID)) return { siteId, look: 'daily', day: text('day') };
  const { outcome } = record(result);
  return typeof outcome === 'string'
    ? { siteId, look: 'robots', hour: text('hour'), outcome }
    : null;
}

/** One event per incident and state, however often a step names it. */
const deliveryEvents = (deliver: readonly ToDeliver[]) =>
  deliver.map(({ accountId, incidentId, state, source }) => ({
    id: `incident-delivery:${incidentId}:${state}`,
    name: 'incident.delivery.requested' as const,
    data: { accountId, incidentId, source },
  }));

export function createIncidentEvaluateFn(work: Pick<IncidentSteps, 'evaluate'>) {
  return inngest.createFunction(
    { id: INCIDENT_EVALUATE_FN_ID, retries: 3, concurrency: { limit: AT_ONCE } },
    [
      { event: 'check.finished' },
      {
        event: 'inngest/function.finished',
        if: LOOK_FN_IDS.map((id) => `event.data.function_id == '${id}'`).join(' || '),
      },
    ],
    async ({ event, step }) => {
      const ended: Ended | null =
        event.name === 'check.finished'
          ? { siteId: event.data.siteId, checkId: event.data.checkId }
          : endedLook(event.data);
      if (ended === null) return { skip: 'not_read' };
      const found = await step.run('evaluate', async () =>
        sized('evaluate', await work.evaluate(ended)),
      );
      if ('skip' in found) return found;
      const { deliver, ...counts } = found;
      if (deliver.length > 0) await step.sendEvent('deliver', deliveryEvents(deliver));
      return counts;
    },
  );
}

export function createIncidentConfirmFn<C extends ConfirmData>(
  work: Pick<IncidentSteps<C>, 'confirm' | 'confirmResult'>,
) {
  return inngest.createFunction(
    { id: INCIDENT_CONFIRM_FN_ID, retries: 3, concurrency: { limit: AT_ONCE } },
    { event: 'incident.confirm.requested' },
    async ({ event, step }) => {
      const data = event.data as unknown as C;
      await step.sleepUntil('due', data.sighting.confirm_at);
      const read = await step.run('confirm', async () =>
        sized('confirm', await work.confirm(data)),
      );
      let answer: Confirmed;
      if ('batchId' in read) {
        let polled: Confirmed | { status: 'running' } = { status: 'running' };
        for (const [i, seconds] of CONFIRM_POLLS_S.entries()) {
          await step.sleep(`wait-${i + 1}`, seconds * 1000);
          const last = i === CONFIRM_POLLS_S.length - 1;
          polled = await step.run(`result-${i + 1}`, async () =>
            sized('result', await work.confirmResult(data, read.batchId, last)),
          );
          if (!('status' in polled)) break;
        }
        if ('status' in polled) return { outcome: 'failed_look', reason: 'timeout' };
        answer = polled;
      } else answer = read;
      if ('skip' in answer) return answer;
      const { deliver = [], ...said } = answer;
      if (deliver.length > 0) await step.sendEvent('deliver', deliveryEvents(deliver));
      return said;
    },
  );
}

export function createIncidentDeliverFn(work: Pick<IncidentSteps, 'deliver'>) {
  return inngest.createFunction(
    {
      id: INCIDENT_DELIVER_FN_ID,
      retries: 4,
      concurrency: [{ key: 'event.data.incidentId', limit: 1 }, { limit: AT_ONCE }],
    },
    { event: 'incident.delivery.requested' },
    async ({ event, step }) => {
      const { accountId, incidentId, source } = event.data;
      for (let n = 1; ; n++) {
        const told = await step.run(`deliver-${n}`, async () =>
          sized('deliver', await work.deliver(accountId, incidentId, source)),
        );
        if ('skip' in told || told.again === null || n === DELIVER_ROUNDS) return told;
        await step.sleepUntil(`again-${n}`, told.again);
      }
    },
  );
}

export function createDigestTickFn(
  work: Pick<IncidentSteps, 'digestsDue'>,
  now: () => number = Date.now,
) {
  return inngest.createFunction(
    { id: DIGEST_TICK_FN_ID, retries: 3, concurrency: { limit: 1 } },
    // Off the hour: an account's Friday 09:00 is due in the hour up to `now`.
    { cron: '3 * * * *' },
    async ({ event, step }) => {
      const at = await step.run('now', async () => {
        // The cron event's own time, so a tick that runs late still covers its own hour.
        const ts = (event as { ts?: unknown } | undefined)?.ts;
        return new Date(typeof ts === 'number' ? ts : now()).toISOString();
      });
      return step.run('due', async () => sized('due', await work.digestsDue(at)));
    },
  );
}

export function createDigestSendFn(work: Pick<IncidentSteps, 'sendDigest'>) {
  return inngest.createFunction(
    { id: DIGEST_SEND_FN_ID, retries: DIGEST_RETRIES, concurrency: { limit: AT_ONCE } },
    { event: 'incident.digest.requested' },
    async ({ event, step }) =>
      step.run('send', async () => sized('send', await work.sendDigest(event.data))),
  );
}
