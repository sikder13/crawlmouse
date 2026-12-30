/**
 * What the outgoing webhook sender (issue #659) runs on in production, over the service-role client a
 * caller gives: functions.ts for the retry function, the settings route for a test message.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { inngest } from '../../inngest';
import { mailPepper } from '../mail/address-hash';
import { webhooksAndDeployHooks } from '../sprint-flags';
import { onForAccount } from '../sprint-preview';
import type { WebhookDeps, WebhookScheduler } from './webhook';
import { webhookPoster } from './webhook-post';
import { supabaseWebhookStore } from './webhook-store';
import { supabaseWebhookVault } from './webhook-vault';

type Env = Readonly<Record<string, string | undefined>>;

/** Retries through `crawlmouse.webhook.retry`. The event names ids and a time. */
export const inngestScheduler: WebhookScheduler = {
  async schedule({ accountId, deliveryId, at }) {
    await inngest.send({
      // One event for each time a delivery is due.
      id: `webhook-retry:${deliveryId}:${at}`,
      name: 'webhook.retry.requested',
      data: { accountId, deliveryId, at },
    });
  },
};

export const webhookDeps = (env: Env, sb: SupabaseClient): WebhookDeps => ({
  on: (accountId) => onForAccount(webhooksAndDeployHooks(env), env, sb, accountId),
  store: supabaseWebhookStore(sb),
  vault: supabaseWebhookVault(sb),
  post: webhookPoster(),
  scheduler: inngestScheduler,
  // Incident delivery adds its own messages here when it is connected.
  message: async (delivery) => (delivery.message_kind === 'test' ? { kind: 'test' } : null),
  pepper: mailPepper(env),
  now: () => new Date(),
  log: (event, fields) => console.warn(JSON.stringify({ event, ...fields })),
});
