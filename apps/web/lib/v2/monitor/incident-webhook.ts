/**
 * The incident sender's webhook port (issue #754): one signed POST for one claimed delivery row.
 * incident-delivery.ts decides who is told, stores the row and holds the retry schedule;
 * docs/ops/incident-webhooks.md is what a receiver reads.
 *
 * Each attempt asks the switch, reads the URL and the signing secret through
 * `read_webhook_destination_for_sending`, and checks that the answer is the row's own destination.
 * `webhookPoster` then checks the URL and the addresses its name resolves to, and follows no redirect.
 *
 * A failure is a short code. The URL and the secret are held for the attempt alone: neither is
 * returned, logged or put in an error.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { webhooksAndDeployHooks } from '../sprint-flags';
import { webhookDestinationHash } from './client-routing-delivery';
import type {
  DeliveryPorts,
  WebhookPayload,
  WebhookResult,
  WebhookTarget,
} from './incident-functions';
import type { IncidentGate } from './incidents-store';
import { slackEscape } from './slack';
import type { PostWebhook } from './webhook-post';
import { signedHeaders } from './webhook-sign';

export interface IncidentWebhookDeps {
  /** Whether V2_WEBHOOKS_AND_DEPLOY_HOOKS is on for the account. */
  on(accountId: string): Promise<boolean>;
  sb: Pick<SupabaseClient, 'rpc' | 'from'>;
  /** Keys the destination hash; null when unset, and then nothing is sent. */
  pepper: string | null;
  post: PostWebhook;
  now(): Date;
}

/**
 * Whether the webhook switch is on for an account, by the engine's own rule for `preview`. A preview
 * list that cannot be read is off: it must not keep the other channels from being told.
 */
export const webhooksOnFor =
  ({ env, engineOn }: IncidentGate, sb: SupabaseClient) =>
  async (accountId: string): Promise<boolean> => {
    const state = webhooksAndDeployHooks(env);
    if (state !== 'preview') return state === 'on';
    return engineOn({ ...env, V2_MONITORING_ENGINE: state }, sb, accountId).catch(() => false);
  };

/** The whole body. `description` has Slack's marks made plain, since a receiver may pass it on. */
export function incidentWebhookBody({ incident, host }: WebhookPayload) {
  const recovered = incident.close_reason === 'recovered';
  return {
    event: recovered ? 'recovered' : 'opened',
    incident_id: incident.id,
    site_id: incident.site_id,
    site_host: host,
    level: incident.level,
    description: slackEscape(incident.five_part?.what_changed ?? ''),
    opened_at: incident.opened_at,
    recovered_at: recovered ? incident.closed_at : null,
  };
}

const ForSending = z
  .array(
    z.object({
      destination_id: z.string(),
      account_id: z.string(),
      site_id: z.string().nullable(),
      webhook_url: z.string(),
      signing_secret: z.string().min(1),
    }),
  )
  .max(1);

const refused = (reason: string): WebhookResult => ({
  ok: false,
  reason,
  errorCode: reason,
  retry: false,
});

/** The one rule for another try: the receiver answered 429, or with a fault of its own. */
const worthRetrying = (status: number | null) =>
  status !== null && (status === 429 || (status >= 500 && status <= 599));

export function incidentWebhook(
  deps: IncidentWebhookDeps,
): Required<Pick<DeliveryPorts, 'sendWebhook' | 'webhooksOn'>> {
  /** The row's own destination, or the code of why there is none to send to. */
  async function destination(to: WebhookTarget): Promise<{ url: string; secret: string } | string> {
    let answer: { data: unknown; error: unknown };
    try {
      answer = await deps.sb.rpc('read_webhook_destination_for_sending', {
        p_account: to.account_id,
        p_site: to.site_id,
        p_destination: to.webhookId,
      });
    } catch {
      return 'destination_unreadable';
    }
    // Zod's error is dropped: it can hold the values it read.
    const read = answer.error ? null : ForSending.safeParse(answer.data);
    if (!read?.success || deps.pepper === null) return 'destination_unreadable';
    const [row] = read.data;
    if (row === undefined) return 'destination_gone';
    const same =
      row.account_id === to.account_id &&
      (row.site_id === null || row.site_id === to.site_id) &&
      webhookDestinationHash(deps.pepper, row.destination_id) === to.destination_hash;
    return same ? { url: row.webhook_url, secret: row.signing_secret } : 'wrong_destination';
  }

  /** What the settings page says of the webhook's last message, as a test send writes it too. */
  async function noteDelivered(to: WebhookTarget, httpStatus: number | null): Promise<void> {
    try {
      await deps.sb
        .from('webhook_destinations')
        .update({
          last_http_status: httpStatus,
          consecutive_failures: 0,
          last_delivered_at: deps.now().toISOString(),
        })
        .eq('id', to.webhookId)
        .eq('account_id', to.account_id);
    } catch {
      // The message is delivered, and its own row is the record; this only summarises it.
    }
  }

  return {
    webhooksOn: deps.on,
    async sendWebhook(to, payload) {
      if (!(await deps.on(to.account_id))) return refused('webhook_switch_off');
      const found = await destination(to);
      if (typeof found === 'string') return refused(found);
      // Serialised once: these bytes are what is signed and what is sent.
      const body = Buffer.from(JSON.stringify(incidentWebhookBody(payload)));
      const headers = signedHeaders(found.secret, body, to.deliveryId, deps.now());
      const result = await deps.post(found.url, body, headers);
      if (result.ok) {
        await noteDelivered(to, result.httpStatus);
        return { ok: true, httpStatus: result.httpStatus };
      }
      const { reason, errorCode, httpStatus } = result;
      return { ok: false, reason, errorCode, retry: worthRetrying(httpStatus) };
    },
  };
}
