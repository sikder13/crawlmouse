/**
 * A database for the outgoing webhook's tests (issue #659): every migration, then the two tables the
 * issue describes, whose migration files reach main apart from this code. Each statement stands down
 * when a migration already made its object. The Vault is a map in memory.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import type { WebhookSecrets, WebhookVault } from '../webhook-vault';

const WEBHOOK_SCHEMA = `
create table if not exists public.webhook_destinations (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  site_id uuid references public.sites (id) on delete cascade,
  label text not null check (char_length(label) between 1 and 120),
  url_vault_secret_id uuid not null,
  signing_vault_secret_id uuid not null,
  url_host text not null check (url_host = lower(url_host)),
  url_last4 text not null check (char_length(url_last4) = 4),
  enabled boolean not null default true,
  min_level text not null default 'worth_knowing'
    check (min_level in ('urgent', 'worth_knowing', 'for_the_record')),
  include_recovery boolean not null default true,
  last_delivered_at timestamptz,
  last_http_status integer,
  consecutive_failures integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique nulls not distinct (account_id, site_id)
);
create table if not exists public.incident_deliveries (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid,
  site_id uuid not null references public.sites (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  idempotency_key text not null unique check (char_length(idempotency_key) between 1 and 200),
  message_kind text not null
    check (message_kind in ('opened', 'escalated', 'recovered', 'reminder', 'digest', 'test')),
  level text not null check (level in ('urgent', 'worth_knowing', 'for_the_record')),
  channel text not null check (channel in ('email', 'slack', 'webhook')),
  destination_hash text not null check (destination_hash ~ '^[0-9a-f]{64}$'),
  destination_label text,
  status text not null check (status in ('pending', 'sent', 'failed', 'suppressed')),
  reason text check (reason ~ '^[a-z0-9_]{1,40}$'),
  attempts integer not null default 0 check (attempts between 0 and 5),
  http_status integer,
  provider_message_id text,
  error_code text check (error_code ~ '^[a-z0-9_]{1,40}$'),
  next_retry_at timestamptz,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((incident_id is null) = (message_kind in ('digest', 'test'))),
  check ((sent_at is not null) = (status = 'sent')),
  check ((reason is not null) = (status in ('failed', 'suppressed'))),
  check (status <> 'suppressed' or (attempts = 0 and next_retry_at is null))
);
grant select, insert, update, delete
  on public.webhook_destinations, public.incident_deliveries to service_role;
`;

export const addWebhookTables = (db: PGlite) => db.exec(WEBHOOK_SCHEMA);

/** The Vault functions the sender waits for, as docs/ops/outgoing-webhooks.md describes them. */
export function memoryVault(db: () => PGlite) {
  const secrets = new Map<string, WebhookSecrets>();
  const vault: WebhookVault = {
    async save(s) {
      if (s.destinationId === null) {
        const { rows } = await db().query<{ id: string }>(
          `insert into public.webhook_destinations (account_id, site_id, label, url_host, url_last4,
             enabled, min_level, include_recovery, url_vault_secret_id, signing_vault_secret_id)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           on conflict (account_id, site_id) do nothing returning id`,
          [
            s.accountId,
            s.siteId,
            s.label,
            s.url!.host,
            s.url!.last4,
            s.enabled,
            s.minLevel,
            s.includeRecovery,
            randomUUID(),
            randomUUID(),
          ],
        );
        if (!rows[0]) return 'conflict';
        secrets.set(rows[0].id, { url: s.url!.value, signingSecret: s.signingSecret! });
        return 'saved';
      }
      const { rows } = await db().query(
        `update public.webhook_destinations
            set label = $3, enabled = $4, min_level = $5, include_recovery = $6,
                url_host = coalesce($7, url_host), url_last4 = coalesce($8, url_last4)
          where id = $1 and account_id = $2 returning id`,
        [
          s.destinationId,
          s.accountId,
          s.label,
          s.enabled,
          s.minLevel,
          s.includeRecovery,
          s.url?.host ?? null,
          s.url?.last4 ?? null,
        ],
      );
      if (rows.length === 0) return 'conflict';
      const had = secrets.get(s.destinationId)!;
      secrets.set(s.destinationId, {
        url: s.url?.value ?? had.url,
        signingSecret: s.signingSecret ?? had.signingSecret,
      });
      return 'saved';
    },
    async read(accountId, destinationId) {
      const { rows } = await db().query(
        `select 1 from public.webhook_destinations where id = $1 and account_id = $2`,
        [destinationId, accountId],
      );
      return rows.length === 1 ? (secrets.get(destinationId) ?? null) : null;
    },
  };
  return { vault, secrets };
}
