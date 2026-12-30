/**
 * What the Alerts page's Rules tab reads (issue #757): the stored alert rules and who they reach, over
 * the caller's own session, so row security and the column grants apply. Each read also names the
 * account acted in or its sites. It writes, seeds and sends nothing.
 *
 * It asks the database six times whatever it finds: the live sites, then the account's rules, the
 * sites' own rules, the seats, the seats' sites and the newest messages. An account with no site stops
 * after the first. A read that fails throws, with Postgres's code only: a message can quote a row.
 *
 * Who is told repeats what the sender reads with the service role (`siteReach`, incident-delivery.ts,
 * and `alert_email_recipients`), from the columns a member may read:
 * - A seat's address is `invited_email`; `users.email` is closed to other members.
 * - A seat scoped to some sites can read its own seat and the owner's alone, so `everyone` says
 *   whether every seat was read.
 * - Whether Slack is connected is not readable by a member. Connecting it puts Slack on each of the
 *   account's rules and disconnecting takes it off (`slackOnRules`, account/alert-rules.ts), so it is
 *   read from those rules. With no account rule it is not known.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { calendarDays, daysBefore } from '../format';
import { instantFromDb } from '../pipeline/rows';
import { DELIVERY_CHANNELS } from '../record/read-deliveries';
import { WINDOW_DAYS } from '../view/incidents';
import type { StoredRules } from '../view/stored-rules';
import { incidentsOnFor } from './incident-state-switch';
import { IN_LIST, PAGE_ROWS } from './paged';
import { SENT_MAX, SENT_SITES_MAX, shownLabel } from './sent-list';

/** The most seats read. */
export const SEATS_MAX = IN_LIST;

/** The kinds `seed_default_alert_rules` adds switched on, by email, where the account has none. */
const SEEDED_ON = [
  'crawler_blocked',
  'text_drop',
  'grade_letter_moved',
  'new_orphans',
  'fix_regressed',
];

const SiteSchema = z.object({
  id: z.string(),
  host: z.string(),
  staging_of_site_id: z.string().nullable(),
  slack_channel: z.string().nullable(),
});
const RuleSchema = z.object({
  site_id: z.string().nullable(),
  kind: z.string(),
  enabled: z.boolean(),
  channels: z.array(z.enum(['email', 'slack'])),
});
const SeatSchema = z.object({
  id: z.string(),
  invited_email: z.string(),
  alert_channels: z.array(z.string()),
  email_weekly_summary: z.boolean(),
  client_scope_all: z.boolean(),
});
const SeatSiteSchema = z.object({ seat_id: z.string(), site_id: z.string() });
const MessageSchema = z.object({
  channel: z.enum(DELIVERY_CHANNELS),
  status: z.string(),
  reason: z.string().nullable(),
  created_at: z.string().transform((v) => instantFromDb(v)),
});

type Rule = z.infer<typeof RuleSchema>;

const columns = (schema: z.ZodObject) => Object.keys(schema.shape).join(', ');

type Answer = { data: unknown; error: { code?: string } | null };

async function rowsOf<S extends z.ZodType>(
  what: string,
  schema: S,
  read: PromiseLike<Answer>,
): Promise<z.infer<S>[]> {
  const { data, error } = await read;
  if (error) throw new Error(`stored rules: ${what}: ${error.code ?? 'error'}`);
  return z.array(schema).parse(data);
}

/** The channels a site's enabled rules name: its own rule of a kind stands in for the account's. */
function channelsOf(account: readonly Rule[], own: readonly Rule[]) {
  const kinds = new Set(own.map((r) => r.kind));
  const applying = [...own, ...account.filter((r) => !kinds.has(r.kind))];
  return new Set(applying.filter((r) => r.enabled).flatMap((r) => r.channels));
}

/**
 * The rules for the account acted in, or null while either incident switch is off for it or for the
 * caller. `admin` is asked for the preview seat alone (`incidentsOnFor`).
 */
export async function readStoredRules(
  deps: {
    session: SupabaseClient;
    admin: SupabaseClient;
    env: Readonly<Record<string, string | undefined>>;
    now: Date;
  },
  who: { userId: string; accountId: string; seatId: string; timezone: string },
): Promise<StoredRules | null> {
  const { session, admin, env } = deps;
  const { accountId, seatId, timezone } = who;
  if (!(await incidentsOnFor(env, admin, who))) return null;

  const found = await rowsOf(
    'sites',
    SiteSchema,
    session
      .from('sites')
      .select(columns(SiteSchema))
      .eq('account_id', accountId)
      .is('removed_at', null)
      .order('id')
      .limit(SENT_SITES_MAX + 1),
  );
  const sites = found.slice(0, SENT_SITES_MAX);
  const cut = { sites: found.length > sites.length };
  if (sites.length === 0) {
    return {
      sites: [],
      rules: 0,
      slack: null,
      defaultsDue: false,
      everyone: true,
      bounced: [],
      cut,
    };
  }
  const siteIds = sites.map((s) => s.id);
  const now = deps.now.toISOString();
  const rules = () =>
    session.from('alert_rules').select(columns(RuleSchema)).eq('account_id', accountId);

  // One rule of each of six kinds for the account and for each site, so neither read is cut short.
  const [account, own, seatRows, scopes, messages] = await Promise.all([
    rowsOf('account rules', RuleSchema, rules().is('site_id', null)),
    rowsOf('site rules', RuleSchema, rules().in('site_id', siteIds)),
    rowsOf(
      'seats',
      SeatSchema,
      session
        .from('seats')
        .select(columns(SeatSchema))
        .eq('account_id', accountId)
        .eq('status', 'active')
        .order('created_at')
        .order('id')
        .limit(SEATS_MAX + 1),
    ),
    rowsOf(
      'seat sites',
      SeatSiteSchema,
      session
        .from('seat_sites')
        .select(columns(SeatSiteSchema))
        .eq('account_id', accountId)
        .limit(PAGE_ROWS),
    ),
    // The messages the Sent log lists, so that a bounce said here is one shown there.
    rowsOf(
      'messages',
      MessageSchema,
      session
        .from('incident_deliveries')
        .select(columns(MessageSchema))
        .eq('account_id', accountId)
        .in('site_id', siteIds)
        .gte('created_at', daysBefore(now, WINDOW_DAYS + 1, timezone))
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(SENT_MAX),
    ),
  ]);

  const seats = seatRows.slice(0, SEATS_MAX);
  const covers = new Set(scopes.map((s) => `${s.seat_id} ${s.site_id}`));
  const slack = account.length === 0 ? null : account.some((r) => r.channels.includes('slack'));
  const kinds = new Set(account.map((r) => r.kind));

  return {
    sites: sites.map((site) => {
      const channels = channelsOf(
        account,
        own.filter((r) => r.site_id === site.id),
      );
      // A staging site is covered by the seats of the site it stages, as `is_member_for_site` reads it.
      const told = seats.filter(
        (s) =>
          s.alert_channels.includes('email') &&
          (s.client_scope_all ||
            [site.id, site.staging_of_site_id].some((id) => covers.has(`${s.id} ${id}`))),
      );
      const labels = (of: typeof told) => of.map((s) => shownLabel('email', s.invited_email));
      return {
        id: site.id,
        host: site.host,
        channels: { email: channels.has('email'), slack: channels.has('slack') },
        emails: labels(told),
        digest: labels(told.filter((s) => s.email_weekly_summary)),
        slackLabel: shownLabel('slack', site.slack_channel),
      };
    }),
    rules: account.length + own.length,
    slack,
    defaultsDue: SEEDED_ON.some((kind) => !kinds.has(kind)),
    everyone:
      seatRows.length === seats.length &&
      scopes.length < PAGE_ROWS &&
      seats.some((s) => s.id === seatId && s.client_scope_all),
    bounced: messages
      .filter(
        (m) =>
          m.channel === 'email' &&
          m.status === 'failed' &&
          m.reason === 'bounced' &&
          calendarDays(m.created_at, now, timezone) <= WINDOW_DAYS,
      )
      .map((m) => m.created_at),
    cut,
  };
}
