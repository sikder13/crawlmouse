/**
 * The last alert to the account's current Slack webhook, when it failed (note 027): what Settings ›
 * Integrations and the Alerts page say instead of "connected" once Slack stops taking the alerts.
 *
 * The webhook is told apart by `alert_events.destination_hash`, the hash alertFn records
 * (`slackDestinationHash`, under the mailer's pepper), so a replaced webhook has a new hash and leaves
 * the old one's failure behind. The URL is read through `account_slack_webhook_url` on the server,
 * hashed, and dropped: it is not returned, logged, or put in an error. A suppressed row is not a post
 * and is passed over. Null with no webhook, on a tier without Slack (the function answers none), or
 * with no pepper.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { slackDestinationHash } from '../monitor/alerts';

export interface SlackFailure {
  /** The fixed code alertFn recorded: `slack_404`, `network`, `exhausted`… */
  code: string;
  /** When the failed alert was recorded. */
  at: string;
}

/** A read of `slackFailure` that failed: which read, and the error's code alone. */
export class SlackFailureReadError extends Error {
  constructor(
    readonly read: 'account_slack_webhook_url' | 'alert_events',
    readonly code: string,
  ) {
    super(`${read}: ${code}`);
    this.name = 'SlackFailureReadError';
  }
}

export async function slackFailure(
  admin: SupabaseClient,
  accountId: string,
  pepper: string | null,
  now: Date,
): Promise<SlackFailure | null> {
  if (pepper === null) return null;
  const { data: url, error } = await admin.rpc('account_slack_webhook_url', {
    p_account: accountId,
    p_now: now.toISOString(),
  });
  if (error) throw new SlackFailureReadError('account_slack_webhook_url', error.code ?? 'error');
  if (typeof url !== 'string') return null;
  const { data, error: readError } = await admin
    .from('alert_events')
    .select('status, reason, sent_at')
    .eq('channel', 'slack')
    .eq('destination_hash', slackDestinationHash(pepper, url))
    .in('status', ['sent', 'failed'])
    .order('sent_at', { ascending: false })
    .limit(1);
  if (readError) throw new SlackFailureReadError('alert_events', readError.code ?? 'error');
  const row = (data as { status: string; reason: string | null; sent_at: string }[] | null)?.[0];
  if (!row || row.status !== 'failed') return null;
  return { code: row.reason ?? 'unknown', at: row.sent_at };
}

/**
 * `slackFailure` for a page (note 029): the lookup is a secondary line, so a failed read costs that
 * line alone. The page renders as though no alert had failed (Slack reads as connected), and what is
 * logged is the read's name and its error's code, never a message, which a database or a proxy may
 * fill with the URL. Anything else thrown is not this lookup's to swallow and is thrown on.
 */
export async function slackFailureForPage(
  admin: SupabaseClient,
  accountId: string,
  pepper: string | null,
  now: Date,
): Promise<SlackFailure | null> {
  try {
    return await slackFailure(admin, accountId, pepper, now);
  } catch (e) {
    if (!(e instanceof SlackFailureReadError)) throw e;
    console.error('[slack-failure] read failed', { read: e.read, code: e.code });
    return null;
  }
}
