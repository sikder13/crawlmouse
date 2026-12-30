/**
 * Where an outgoing webhook's URL and signing secret are kept (issue #659): Supabase Vault, reached
 * through three database functions that `service_role` alone may call. They are described in
 * docs/ops/outgoing-webhooks.md. An error here carries a short code, and no text of the database's.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { LEVELS } from './incidents';
import type { WebhookDestination } from './webhook-store';

export interface WebhookSecrets {
  url: string;
  signingSecret: string;
}

/** On a destination that exists, null keeps what is stored. On a new one it is the database's default. */
export interface SaveDestination {
  accountId: string;
  /** Null for the account-wide destination. */
  siteId: string | null;
  /** The destination this must be, or null for whichever one the scope has, or a new one. */
  destinationId: string | null;
  label: string;
  /** A new destination needs both of these. */
  url: string | null;
  signingSecret: string | null;
  enabled: boolean | null;
  minLevel: WebhookDestination['min_level'] | null;
  includeRecovery: boolean | null;
}

const SavedSchema = z.object({
  id: z.string(),
  site_id: z.string().nullable(),
  label: z.string(),
  url_host: z.string(),
  url_last4: z.string(),
  enabled: z.boolean(),
  min_level: z.enum(LEVELS),
  include_recovery: z.boolean(),
  created: z.boolean(),
  signing_changed: z.boolean(),
});
/** The destination as it is after a save, and what the save did. */
export type SavedDestination = z.infer<typeof SavedSchema>;

export interface WebhookVault {
  /** Creates the scope's destination, or changes the one it has, secrets and row together. */
  save(input: SaveDestination): Promise<SavedDestination>;
  /** Replaces the destination's signing secret at once. */
  rotate(accountId: string, destinationId: string, signingSecret: string): Promise<void>;
  /** That destination's URL and signing secret, or null when it cannot be sent to: off, or gone. */
  read(accountId: string, destinationId: string): Promise<WebhookSecrets | null>;
}

/** Vault could not be reached or did not answer as described. No secret is stored elsewhere instead. */
export class WebhookVaultUnavailable extends Error {
  constructor(code = 'error') {
    super(`webhook secret storage is not available: ${code}`);
    this.name = 'WebhookVaultUnavailable';
  }
}

export type VaultRefusal = 'not_found' | 'invalid' | 'upgrade_required';

/** The database refused a save or a rotation, and changed nothing. */
export class WebhookVaultRefused extends Error {
  constructor(readonly why: VaultRefusal) {
    super(`webhook destination refused: ${why}`);
    this.name = 'WebhookVaultRefused';
  }
}

const REFUSALS = new Map<string, VaultRefusal>([
  ['P0002', 'not_found'],
  ['22023', 'invalid'],
  ['23514', 'upgrade_required'],
]);

function refusedOrUnavailable({ code }: { code?: string }): Error {
  const why = REFUSALS.get(code ?? '');
  return why ? new WebhookVaultRefused(why) : new WebhookVaultUnavailable(code || undefined);
}

/** The answer in the shape the function promises. Zod's own error is dropped with the values it read. */
function shaped<T>(schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new WebhookVaultUnavailable('unexpected_answer');
  return parsed.data;
}

function same(got: string | null, want: string | null): void {
  if (got !== want) throw new WebhookVaultUnavailable('wrong_destination');
}

const RotatedSchema = z.object({ id: z.string(), rotated: z.literal(true) });
const ForSendingSchema = z
  .array(
    z.object({
      destination_id: z.string(),
      account_id: z.string(),
      webhook_url: z.string(),
      signing_secret: z.string(),
    }),
  )
  .max(1);

/** Over the service-role client. */
export function supabaseWebhookVault(sb: Pick<SupabaseClient, 'rpc'>): WebhookVault {
  return {
    async save(s) {
      const { data, error } = await sb.rpc('save_webhook_destination', {
        p_account: s.accountId,
        p_site: s.siteId,
        p_label: s.label,
        p_url: s.url,
        p_signing_secret: s.signingSecret,
        p_enabled: s.enabled,
        p_min_level: s.minLevel,
        p_include_recovery: s.includeRecovery,
        p_destination: s.destinationId,
      });
      if (error) throw refusedOrUnavailable(error);
      const saved = shaped(SavedSchema, data);
      same(saved.site_id, s.siteId);
      if (s.destinationId !== null) same(saved.id, s.destinationId);
      return saved;
    },

    async rotate(accountId, destinationId, signingSecret) {
      const { data, error } = await sb.rpc('rotate_webhook_signing_secret', {
        p_account: accountId,
        p_destination: destinationId,
        p_new_signing_secret: signingSecret,
      });
      if (error) throw refusedOrUnavailable(error);
      same(shaped(RotatedSchema, data).id, destinationId);
    },

    async read(accountId, destinationId) {
      // No site is named, so the function answers for this destination and falls back to no other.
      const { data, error } = await sb.rpc('read_webhook_destination_for_sending', {
        p_account: accountId,
        p_site: null,
        p_destination: destinationId,
      });
      if (error) throw new WebhookVaultUnavailable(error.code || undefined);
      const [row] = shaped(ForSendingSchema, data);
      if (row === undefined) return null;
      same(row.account_id, accountId);
      same(row.destination_id, destinationId);
      return { url: row.webhook_url, signingSecret: row.signing_secret };
    },
  };
}
