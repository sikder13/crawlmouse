/**
 * The rows an outgoing webhook reads and writes (issue #659), over the service role: its
 * `webhook_destinations`, its `incident_deliveries`, and what the account and site are now. Each query
 * names the account. No query selects a Vault id, and an error carries the database's code and not its
 * text.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { effectiveTier, type Tier } from '../../entitlement-v2';
import { ACCOUNT_CLOCK_COLUMNS, clockFromAccountRow } from '../pipeline/account-clock';
import {
  DeliverySchema,
  NewDeliverySchema,
  type Delivery,
  type DeliveryRows,
  type NewDelivery,
} from '../record/read-deliveries';
import { LEVELS } from './incidents';

const DestinationSchema = z.object({
  id: z.string(),
  account_id: z.string(),
  site_id: z.string().nullable(),
  label: z.string(),
  url_host: z.string(),
  url_last4: z.string(),
  enabled: z.boolean(),
  min_level: z.enum(LEVELS),
  include_recovery: z.boolean(),
  consecutive_failures: z.number(),
});
export type WebhookDestination = z.infer<typeof DestinationSchema>;

const DESTINATION_COLUMNS = Object.keys(DestinationSchema.shape).join(', ');

/** What an account and one of its sites are at the moment of an attempt. */
export type Standing =
  | { ok: true; tier: Tier }
  | { ok: false; reason: 'account_gone' | 'site_removed' };

/** What an attempt changes on its delivery row. */
export type Outcome = Pick<
  NewDelivery,
  | 'status'
  | 'reason'
  | 'http_status'
  | 'error_code'
  | 'next_retry_at'
  | 'sent_at'
  | 'updated_at'
  | 'attempts'
>;

export interface WebhookStore {
  /** The account's destinations: its account-wide one and each site's. */
  destinations(accountId: string): Promise<WebhookDestination[]>;
  /** Changes what is not secret; false when the account has no such destination. */
  updateSettings(
    accountId: string,
    destinationId: string,
    values: Pick<WebhookDestination, 'label' | 'enabled' | 'min_level' | 'include_recovery'>,
    at: string,
  ): Promise<boolean>;
  /** Deletes the row; the database's trigger deletes its two secrets. False when there is none. */
  remove(accountId: string, destinationId: string): Promise<boolean>;
  /** Records how the last attempt went. It leaves `enabled` alone. */
  noteAttempt(
    destination: WebhookDestination,
    httpStatus: number | null,
    sentAt: string | null,
  ): Promise<void>;
  standing(accountId: string, siteId: string, now: Date): Promise<Standing>;
  /** Whether this destination has a `sent` row for the incident, other than a recovery. */
  wasTold(accountId: string, incidentId: string, destinationHash: string): Promise<boolean>;
  /** Stores the row unless its key is taken, and answers the row that holds the key. */
  open(row: NewDelivery): Promise<Delivery | null>;
  delivery(accountId: string, deliveryId: string): Promise<Delivery | null>;
  /**
   * Moves the row from the state `seen` holds to `next`, and answers whether this call did: two calls
   * that saw the same state cannot both.
   */
  move(seen: Delivery, next: Outcome): Promise<boolean>;
  /** `readDeliveries`' port: a site's webhook deliveries of this account. */
  rowsOf(accountId: string): DeliveryRows;
}

const DELIVERY_COLUMNS = Object.keys(DeliverySchema.shape).join(', ');

function failed(what: string, error: { code?: string }): never {
  throw new Error(`webhook: ${what} failed: ${error.code || 'error'}`);
}

const iso = (v: unknown) => (typeof v === 'string' ? new Date(v).toISOString() : v);
const DELIVERY_TIMES = ['next_retry_at', 'created_at', 'sent_at', 'updated_at'] as const;

/** PostgREST writes a timestamp with an offset; the contract reads it as UTC with a Z. */
const utc = (row: Record<string, unknown>): Record<string, unknown> => ({
  ...row,
  ...Object.fromEntries(DELIVERY_TIMES.map((k) => [k, iso(row[k])])),
});

const toDelivery = (row: unknown): Delivery | null =>
  row === null ? null : DeliverySchema.parse(utc(row as Record<string, unknown>));

export function supabaseWebhookStore(sb: SupabaseClient): WebhookStore {
  return {
    async destinations(accountId) {
      const { data, error } = await sb
        .from('webhook_destinations')
        .select(DESTINATION_COLUMNS)
        .eq('account_id', accountId);
      if (error) failed('reading destinations', error);
      return z.array(DestinationSchema).parse(data);
    },

    async updateSettings(accountId, destinationId, values, at) {
      const { data, error } = await sb
        .from('webhook_destinations')
        .update({ ...values, updated_at: at })
        .eq('id', destinationId)
        .eq('account_id', accountId)
        .select('id');
      if (error) failed('updating a destination', error);
      return (data ?? []).length === 1;
    },

    async remove(accountId, destinationId) {
      const { data, error } = await sb
        .from('webhook_destinations')
        .delete()
        .eq('id', destinationId)
        .eq('account_id', accountId)
        .select('id');
      if (error) failed('deleting a destination', error);
      return (data ?? []).length === 1;
    },

    async noteAttempt(d, httpStatus, sentAt) {
      const { error } = await sb
        .from('webhook_destinations')
        .update({
          last_http_status: httpStatus,
          consecutive_failures: sentAt === null ? d.consecutive_failures + 1 : 0,
          ...(sentAt === null ? {} : { last_delivered_at: sentAt }),
        })
        .eq('id', d.id)
        .eq('account_id', d.account_id);
      if (error) failed('recording an attempt', error);
    },

    async standing(accountId, siteId, now) {
      const account = await sb
        .from('accounts')
        .select(`deleted_at, deletion_confirmed_at, ${ACCOUNT_CLOCK_COLUMNS}`)
        .eq('id', accountId)
        .maybeSingle();
      if (account.error) failed('reading the account', account.error);
      const row = account.data as Record<string, unknown> | null;
      if (row === null || row.deleted_at !== null || row.deletion_confirmed_at !== null) {
        return { ok: false, reason: 'account_gone' };
      }
      const site = await sb
        .from('sites')
        .select('id')
        .eq('id', siteId)
        .eq('account_id', accountId)
        .is('removed_at', null)
        .maybeSingle();
      if (site.error) failed('reading the site', site.error);
      if (site.data === null) return { ok: false, reason: 'site_removed' };
      return { ok: true, tier: effectiveTier(clockFromAccountRow(row), now) };
    },

    async wasTold(accountId, incidentId, destinationHash) {
      const { data, error } = await sb
        .from('incident_deliveries')
        .select('id')
        .eq('account_id', accountId)
        .eq('incident_id', incidentId)
        .eq('channel', 'webhook')
        .eq('destination_hash', destinationHash)
        .eq('status', 'sent')
        .neq('message_kind', 'recovered')
        .limit(1);
      if (error) failed('reading who was told', error);
      return (data ?? []).length > 0;
    },

    async open(row) {
      const { error } = await sb.from('incident_deliveries').upsert(NewDeliverySchema.parse(row), {
        onConflict: 'idempotency_key',
        ignoreDuplicates: true,
      });
      if (error) failed('storing a delivery', error);
      const held = await sb
        .from('incident_deliveries')
        .select(DELIVERY_COLUMNS)
        .eq('idempotency_key', row.idempotency_key)
        .eq('account_id', row.account_id)
        .maybeSingle();
      if (held.error) failed('reading a delivery', held.error);
      return toDelivery(held.data);
    },

    async delivery(accountId, deliveryId) {
      const { data, error } = await sb
        .from('incident_deliveries')
        .select(DELIVERY_COLUMNS)
        .eq('id', deliveryId)
        .eq('account_id', accountId)
        .eq('channel', 'webhook')
        .maybeSingle();
      if (error) failed('reading a delivery', error);
      return toDelivery(data);
    },

    async move(seen, next) {
      // Each claim adds an attempt, so status and attempts together name one state of the row.
      const { data, error } = await sb
        .from('incident_deliveries')
        .update({ ...next })
        .eq('id', seen.id)
        .eq('account_id', seen.account_id)
        .eq('status', seen.status)
        .eq('attempts', seen.attempts)
        .select('id');
      if (error) failed('updating a delivery', error);
      return (data ?? []).length === 1;
    },

    rowsOf: (accountId) => ({
      async rows({ siteId, incidentId }) {
        let query = sb
          .from('incident_deliveries')
          .select(DELIVERY_COLUMNS)
          .eq('account_id', accountId)
          .eq('site_id', siteId)
          .eq('channel', 'webhook');
        if (incidentId !== undefined) query = query.eq('incident_id', incidentId);
        const { data, error } = await query;
        if (error) failed('reading deliveries', error);
        return (data as unknown as Record<string, unknown>[]).map(utc);
      },
    }),
  };
}
