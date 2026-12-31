/**
 * The account frame in one call (`account_frame`, migration 20261230000002): the caller's active seats
 * and, for the account they act in, the rows their own session reads of it. With V2_ACCOUNT_FRAME_FN
 * on, the viewer's read and the account loaders take them from here; off, each asks for its own.
 *
 * The function is SECURITY INVOKER and called with the caller's own client, so row security and column
 * grants decide what is in it. What the caller cannot read is not here: the owner's address, the card
 * and the sites' records stay with the service role, asked after this has answered.
 *
 * A request reads an account's frame once (React's `cache()`, keyed by the client), and never hands it
 * to another request. Outside a server render nothing is kept, and each caller asks.
 */
import { AlertRuleKindSchema, SeatRoleSchema } from '@crawlmouse/types/v2';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cache } from 'react';
import { z } from 'zod';
import { SeatRow } from './seat-pick';

/**
 * A row holding at least `columns`, its values as PostgREST gives them: whoever reads a value checks it
 * as it checks one from a select.
 */
const rowOf = (columns: string) =>
  z.record(z.string(), z.unknown()).superRefine((row, ctx) => {
    for (const column of columns.split(', ')) {
      if (!Object.hasOwn(row, column))
        ctx.addIssue({ code: 'custom', message: `no column ${column}` });
    }
  });

const NoAccount = z.object({ seats: z.array(SeatRow), account: z.null() });

const WithAccount = z.object({
  seats: z.array(SeatRow),
  account: rowOf(
    'id, kind, name, state, tier, past_due_tier, past_due_since, trial_variant, trial_ends_at, ' +
      'trial_used_at, timezone, seat_limit, site_limit, competitor_limit, state_history, ' +
      'email_change_notes, email_trial_reminder, current_subscription_id',
  ),
  member_role: SeatRoleSchema.nullable(),
  account_seats: z.array(
    rowOf(
      'id, account_id, user_id, invited_email, name, role, status, alert_channels, theme, ' +
        'created_at, accepted_at, client_scope_all',
    ),
  ),
  seat_sites: z.array(rowOf('seat_id, site_id')),
  site_ids: z.array(z.string()),
  alert_rules: z.array(
    rowOf(
      'id, account_id, site_id, kind, enabled, threshold_points, channels, last_fired_at, ' +
        'last_fired_check_id',
    ),
  ),
  subscription: rowOf('id, status, interval, current_period_end, cancel_at_period_end').nullable(),
});

const Frame = z.union([NoAccount, WithAccount]);

/** The caller's seats, with an account's rows when one is chosen and there for them. */
export type AccountFrame = z.infer<typeof Frame>;
/** A frame that holds an account. */
export type HeldAccount = z.infer<typeof WithAccount>;

async function ask(session: SupabaseClient, chosen: string | null): Promise<AccountFrame> {
  const { data, error } = await session.rpc('account_frame', { p_chosen: chosen });
  if (error) throw new Error(`account_frame failed: ${error.message}`);
  return Frame.parse(data);
}

/** The frames this request has asked for with a client, by the account each was asked for or holds. */
const asked = cache((_session: SupabaseClient) => new Map<string, Promise<AccountFrame>>());

/**
 * The caller's frame. `chosen` is followed only when it is the account of one of their active seats;
 * otherwise the account is that of their only seat, or none with several.
 */
export async function readFrame(
  session: SupabaseClient,
  chosen: string | null,
): Promise<AccountFrame> {
  const frames = asked(session);
  const key = chosen ?? '';
  const known = frames.get(key);
  if (known) return known;
  const asking = ask(session, chosen);
  frames.set(key, asking);
  const frame = await asking;
  if (frame.account !== null) frames.set(frame.account.id as string, asking);
  return frame;
}

/** `accountId`'s rows as the caller reads them, or null when it is not an account they sit on. */
export async function readHeldAccount(
  session: SupabaseClient,
  accountId: string,
): Promise<HeldAccount | null> {
  const frame = await readFrame(session, accountId);
  return frame.account !== null && frame.account.id === accountId ? frame : null;
}

/**
 * The account-wide alert rules of `held`, or null when they have to be read: a page that stores an
 * account's missing default rules may have done so since. An account that holds every kind has none
 * to store (`seed_default_alert_rules` adds a kind only where there is none).
 */
export function settledRules(held: HeldAccount): HeldAccount['alert_rules'] | null {
  const kinds = new Set(held.alert_rules.map((r) => r.kind));
  return AlertRuleKindSchema.options.every((kind) => kinds.has(kind)) ? held.alert_rules : null;
}
