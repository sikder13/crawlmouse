/**
 * The outgoing webhook sender (issue #659), behind V2_WEBHOOKS_AND_DEPLOY_HOOKS. Incident delivery is
 * to call it; today only the settings route's test message does.
 *
 * - `webhookTarget` names the destination a site's messages go to, for the planners in
 *   delivery-rules.ts. `deliverWebhook` makes a planned delivery's first attempt. `retryWebhook` makes
 *   a later one, when the scheduler's event is due (inngest/webhook.ts).
 * - Each attempt first reads the switch, the account, its tier, the site and the destination, and holds
 *   the message to `refusalOf`.
 * - An attempt is claimed on the delivery's row before anything is sent (`WebhookStore.move`), so of two
 *   calls that see the same row one sends. A claim whose outcome was never stored is taken over after
 *   `CLAIM_MS`, and a message may then arrive twice, under one delivery id.
 * - A failed attempt is tried again after `BACKOFF_MS`, up to `MAX_ATTEMPTS`. The destination stays on.
 */
import { createHmac } from 'node:crypto';
import { toPersistableText } from '@crawlmouse/engine';
import type { Delivery } from '../record/read-deliveries';
import {
  deliveryRow,
  LEVEL_DELIVERY,
  type Destination,
  type PlannedDelivery,
} from './delivery-rules';
import { buildFiveParts, FIVE_PARTS, type FiveParts } from './five-parts';
import { LEVELS, type Level } from './incidents';
import { slackEscape } from './slack';
import type { PostWebhook } from './webhook-post';
import { signedHeaders } from './webhook-sign';
import type { Outcome, WebhookDestination, WebhookStore } from './webhook-store';
import type { WebhookSecrets, WebhookVault } from './webhook-vault';

const MINUTE_MS = 60_000;
export const MAX_ATTEMPTS = 5;
/** The wait after the first failed attempt, the second, and so on. */
export const BACKOFF_MS = [1, 5, 30, 120].map((m) => m * MINUTE_MS);
/** How long a claimed attempt has to store its outcome: well past the post's own time limit. */
export const CLAIM_MS = 2 * MINUTE_MS;
/** The most incidents one digest lists; `more` counts the rest. */
export const DIGEST_MAX = 50;

/** What a message says. The caller vouches that it is about the planned delivery's own site. */
export type WebhookMessage =
  | { kind: 'incident'; parts: FiveParts }
  | {
      kind: 'digest';
      incidents: readonly { incident_id: string; level: Level; parts: FiveParts }[];
    }
  | { kind: 'test' };

export interface WebhookRetry {
  accountId: string;
  deliveryId: string;
  /** When it is due, ISO. */
  at: string;
}

/** Calls `retryWebhook` at the given time, durably. Asked twice for one time, it calls once. */
export interface WebhookScheduler {
  schedule(retry: WebhookRetry): Promise<void>;
}

export interface WebhookDeps {
  /** Whether the switch is on for the account. */
  on(accountId: string): Promise<boolean>;
  store: WebhookStore;
  vault: WebhookVault;
  post: PostWebhook;
  scheduler: WebhookScheduler;
  /** A stored delivery's message, built again for a retry; null when there is nothing left to say. */
  message(delivery: Delivery): Promise<WebhookMessage | null>;
  /** Keys the destination hash. */
  pepper: string | null;
  now(): Date;
  /** Ids and short codes only. */
  log(event: string, fields: Readonly<Record<string, unknown>>): void;
}

export type WebhookResult =
  /** The switch is off for the account: nothing was sent or written. */
  | { outcome: 'off' }
  /** Planned for later: nothing was sent or written. */
  | { outcome: 'not_due'; at: string }
  /** Not sent, and it will not be. */
  | { outcome: 'not_sent'; reason: string }
  /** Another attempt is under way or due; the scheduler has been asked for `at`. */
  | { outcome: 'waiting'; at: string }
  /** This delivery already ended, or another call has the attempt. */
  | { outcome: 'duplicate' }
  | { outcome: 'sent' }
  /** The attempt failed; `retryAt` is null after the last one. */
  | { outcome: 'failed'; reason: string; retryAt: string | null };

/** A destination as its delivery rows name it. The hash is of its id, so it outlives a new URL. */
export function destinationFor(
  deps: Pick<WebhookDeps, 'pepper'>,
  d: Pick<WebhookDestination, 'id' | 'label'>,
): Destination {
  if (deps.pepper === null) throw new Error('webhook: no key to hash a destination with');
  return {
    channel: 'webhook',
    destination_hash: createHmac('sha256', deps.pepper).update(`webhook:${d.id}`).digest('hex'),
    destination_label: d.label,
  };
}

/** Where a site's messages go: its own destination when that is on, else the account's when that is. */
export async function webhookTarget(
  deps: Pick<WebhookDeps, 'on' | 'store' | 'pepper'>,
  accountId: string,
  siteId: string,
): Promise<Destination | null> {
  if (!(await deps.on(accountId))) return null;
  const on = (await deps.store.destinations(accountId)).filter((d) => d.enabled);
  const found = on.find((d) => d.site_id === siteId) ?? on.find((d) => d.site_id === null) ?? null;
  return found && destinationFor(deps, found);
}

type Subject = Pick<
  Delivery,
  'account_id' | 'site_id' | 'incident_id' | 'message_kind' | 'level' | 'destination_hash'
>;

/** Why a destination's settings and the delivery rules leave a message out, or null to send it. */
export function refusalOf(
  d: Pick<WebhookDestination, 'enabled' | 'min_level' | 'include_recovery'>,
  { message_kind, level }: Pick<Subject, 'message_kind' | 'level'>,
): string | null {
  if (!d.enabled) return 'destination_off';
  if (message_kind === 'test') return null;
  if (message_kind === 'recovered') {
    if (!d.include_recovery) return 'recovery_off';
  } else if (message_kind === 'opened' || message_kind === 'digest') {
    const how = message_kind === 'opened' ? 'at_once' : 'weekly_digest';
    if (LEVEL_DELIVERY[level] !== how) return 'level_not_sent';
  } else {
    return 'not_planned';
  }
  // LEVELS runs from the most urgent down.
  return LEVELS.indexOf(level) > LEVELS.indexOf(d.min_level) ? 'below_min_level' : null;
}

type Ready = { ok: true; destination: WebhookDestination; secrets: WebhookSecrets };

async function prepare(
  deps: WebhookDeps,
  about: Subject,
): Promise<Ready | { ok: false; reason: string }> {
  const no = (reason: string) => ({ ok: false, reason }) as const;
  const standing = await deps.store.standing(about.account_id, about.site_id, deps.now());
  if (!standing.ok) return no(standing.reason);
  if (standing.tier === 'free') return no('plan_free');
  const destination = (await deps.store.destinations(about.account_id)).find(
    (d) =>
      (d.site_id === null || d.site_id === about.site_id) &&
      destinationFor(deps, d).destination_hash === about.destination_hash,
  );
  if (!destination) return no('destination_gone');
  const refusal = refusalOf(destination, about);
  if (refusal !== null) return no(refusal);
  if (about.message_kind === 'recovered') {
    const { account_id, incident_id, destination_hash } = about;
    if (!(await deps.store.wasTold(account_id, incident_id!, destination_hash))) {
      return no('not_told');
    }
  }
  const secrets = await deps.vault.read(about.account_id, destination.id);
  return secrets === null ? no('destination_gone') : { ok: true, destination, secrets };
}

const TEST_PARTS = buildFiveParts({
  what_changed: 'Nothing. This is a test message from Crawlmouse.',
  where: 'Your webhook settings.',
  likely_cause: 'Someone on your account sent a test.',
  next_step: 'Check the signature, then answer with a 2xx status.',
  what_tested: 'Whether this address accepts a signed message.',
});

/**
 * The parts with Slack's marks made plain, since a receiver may pass them on to Slack: `&`, `<` and `>`
 * become `&amp;`, `&lt;` and `&gt;`.
 */
const plainParts = (parts: FiveParts): FiveParts =>
  Object.fromEntries(FIVE_PARTS.map((k) => [k, slackEscape(parts[k])])) as FiveParts;

/** The body of a delivery: its identifiers, then the five parts, or a digest's incidents. */
export function webhookBody(
  row: Pick<Delivery, 'id' | 'message_kind' | 'level' | 'site_id' | 'incident_id' | 'created_at'>,
  message: WebhookMessage,
): Record<string, unknown> {
  const kind =
    row.message_kind === 'digest' || row.message_kind === 'test' ? row.message_kind : 'incident';
  if (message.kind !== kind) {
    throw new RangeError(`a ${row.message_kind} delivery does not carry a ${message.kind} message`);
  }
  const head = {
    delivery_id: row.id,
    message_kind: row.message_kind,
    level: row.level,
    site_id: row.site_id,
    incident_id: row.incident_id,
    created_at: row.created_at,
  };
  if (message.kind !== 'digest') {
    return { ...head, ...plainParts(message.kind === 'test' ? TEST_PARTS : message.parts) };
  }
  const shown = message.incidents.slice(0, DIGEST_MAX);
  return {
    ...head,
    incidents: shown.map((i) => ({
      incident_id: i.incident_id,
      level: i.level,
      ...plainParts(i.parts),
    })),
    more: message.incidents.length - shown.length,
  };
}

const after = (at: Date | string, ms: number) =>
  new Date(new Date(at).getTime() + ms).toISOString();

/** What a stored delivery is ready for: an attempt now, nothing until `wait`, or nothing more. */
function stateOf(row: Delivery, now: Date): 'free' | 'lost' | 'ended' | { wait: string } {
  const due = (at: string) => Date.parse(at) <= now.getTime();
  if (row.status === 'failed' && row.next_retry_at !== null) {
    return due(row.next_retry_at) ? 'free' : { wait: row.next_retry_at };
  }
  if (row.status !== 'pending') return 'ended';
  if (row.attempts === 0) return 'free';
  const until = after(row.updated_at, CLAIM_MS);
  if (!due(until)) return { wait: until };
  return row.attempts < MAX_ATTEMPTS ? 'free' : 'lost';
}

const BLANK = {
  reason: null,
  http_status: null,
  error_code: null,
  next_retry_at: null,
  sent_at: null,
};

/** Ends a delivery without another attempt. One never tried is `suppressed`. */
async function end(deps: WebhookDeps, row: Delivery, reason: string): Promise<WebhookResult> {
  const next: Outcome = {
    ...BLANK,
    status: row.attempts === 0 ? 'suppressed' : 'failed',
    reason,
    http_status: row.http_status,
    error_code: row.error_code,
    attempts: row.attempts,
    updated_at: deps.now().toISOString(),
  };
  if (!(await deps.store.move(row, next))) return { outcome: 'duplicate' };
  return { outcome: 'not_sent', reason };
}

/** The state's own answer, or null when the row is free to be tried. */
async function held(deps: WebhookDeps, row: Delivery): Promise<WebhookResult | null> {
  const state = stateOf(row, deps.now());
  if (state === 'free') return null;
  if (state === 'ended') return { outcome: 'duplicate' };
  if (state === 'lost') return end(deps, row, 'interrupted');
  await deps.scheduler.schedule({
    accountId: row.account_id,
    deliveryId: row.id,
    at: state.wait,
  });
  return { outcome: 'waiting', at: state.wait };
}

async function attempt(
  deps: WebhookDeps,
  row: Delivery,
  { destination, secrets }: Ready,
  message: WebhookMessage,
): Promise<WebhookResult> {
  // Serialised once: these bytes are what is signed and what is sent.
  const body = Buffer.from(JSON.stringify(webhookBody(row, message)));
  const started = deps.now();
  const claim: Outcome = {
    ...BLANK,
    status: 'pending',
    attempts: row.attempts + 1,
    updated_at: started.toISOString(),
  };
  if (!(await deps.store.move(row, claim))) return { outcome: 'duplicate' };
  const claimed: Delivery = { ...row, ...claim };

  const headers = signedHeaders(secrets.signingSecret, body, row.id, started);
  const result = await deps.post(secrets.url, body, headers);
  const at = deps.now();
  const wait = BACKOFF_MS[claimed.attempts - 1];
  const retryAt =
    result.ok || claimed.attempts >= MAX_ATTEMPTS || wait === undefined ? null : after(at, wait);
  const stored = await deps.store.move(claimed, {
    ...BLANK,
    attempts: claimed.attempts,
    http_status: result.httpStatus,
    updated_at: at.toISOString(),
    ...(result.ok
      ? { status: 'sent', sent_at: at.toISOString() }
      : {
          status: 'failed',
          reason: result.reason,
          error_code: result.errorCode,
          next_retry_at: retryAt,
        }),
  });
  const ids = { deliveryId: row.id, accountId: row.account_id, attempt: claimed.attempts };
  try {
    await deps.store.noteAttempt(
      destination,
      result.httpStatus,
      result.ok ? at.toISOString() : null,
    );
  } catch {
    // The delivery's own row is the record; the destination's counters only summarise it.
    deps.log('webhook.note_failed', ids);
  }
  if (result.ok) return { outcome: 'sent' };
  deps.log('webhook.attempt_failed', { ...ids, reason: result.reason, code: result.errorCode });
  if (!stored) return { outcome: 'duplicate' };
  if (retryAt !== null) {
    await deps.scheduler.schedule({ accountId: row.account_id, deliveryId: row.id, at: retryAt });
  }
  return { outcome: 'failed', reason: result.reason, retryAt };
}

/** Sends a planned webhook delivery, once for its idempotency key however often it is called. */
export async function deliverWebhook(
  deps: WebhookDeps,
  planned: PlannedDelivery,
  message: WebhookMessage,
): Promise<WebhookResult> {
  if (planned.channel !== 'webhook') throw new RangeError('not a webhook delivery');
  if (!(await deps.on(planned.account_id))) return { outcome: 'off' };
  const now = deps.now();
  if (Date.parse(planned.send_at) > now.getTime()) {
    return { outcome: 'not_due', at: planned.send_at };
  }
  const ready = await prepare(deps, planned);
  if (!ready.ok) return { outcome: 'not_sent', reason: ready.reason };
  const label = planned.destination_label;
  const row = await deps.store.open(
    deliveryRow(
      { ...planned, destination_label: label === null ? null : toPersistableText(label, 120) },
      { status: 'pending' },
      now.toISOString(),
    ),
  );
  if (row === null) return { outcome: 'not_sent', reason: 'key_taken' };
  return (await held(deps, row)) ?? attempt(deps, row, ready, message);
}

/** Makes a stored delivery's next attempt, if it is due and still allowed. */
export async function retryWebhook(
  deps: WebhookDeps,
  { accountId, deliveryId }: Pick<WebhookRetry, 'accountId' | 'deliveryId'>,
): Promise<WebhookResult> {
  if (!(await deps.on(accountId))) return { outcome: 'off' };
  const row = await deps.store.delivery(accountId, deliveryId);
  if (row === null) return { outcome: 'not_sent', reason: 'delivery_gone' };
  const answer = await held(deps, row);
  if (answer !== null) return answer;
  const ready = await prepare(deps, row);
  if (!ready.ok) return end(deps, row, ready.reason);
  const message = await deps.message(row);
  if (message === null) return end(deps, row, 'message_gone');
  return attempt(deps, row, ready, message);
}
