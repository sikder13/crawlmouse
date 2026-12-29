/**
 * Where an outgoing webhook's URL and signing secret are kept (issue #659): Supabase Vault, reached
 * through this interface alone. The database has no function yet that writes or reads them for
 * `webhook_destinations`, so the one implementation here refuses both. The functions it waits for are
 * listed in docs/ops/outgoing-webhooks.md.
 */
import 'server-only';
import type { WebhookDestination } from './webhook-store';

export interface WebhookSecrets {
  url: string;
  signingSecret: string;
}

export interface SaveDestination {
  accountId: string;
  /** Null for the account-wide destination. */
  siteId: string | null;
  /** The destination to change, or null to create the scope's one. */
  destinationId: string | null;
  /** A new URL with what a page may show of it, or null to keep the stored one. */
  url: { value: string; host: string; last4: string } | null;
  /** A new signing secret, or null to keep the stored one. */
  signingSecret: string | null;
  label: string;
  enabled: boolean;
  minLevel: WebhookDestination['min_level'];
  includeRecovery: boolean;
}

export interface WebhookVault {
  /**
   * Writes the given secrets to Vault and the destination's row, together or not at all. Answers
   * `conflict` when the scope already has a destination and none was named, or the named one is gone.
   */
  save(input: SaveDestination): Promise<'saved' | 'conflict'>;
  /** The account's destination's URL and signing secret, or null when it has no such destination. */
  read(accountId: string, destinationId: string): Promise<WebhookSecrets | null>;
}

export class WebhookVaultUnavailable extends Error {
  constructor() {
    super('webhook secret storage is not available');
    this.name = 'WebhookVaultUnavailable';
  }
}

/** Refuses every read and write: no secret is stored anywhere else instead. */
export const closedWebhookVault: WebhookVault = {
  save: async () => {
    throw new WebhookVaultUnavailable();
  },
  read: async () => {
    throw new WebhookVaultUnavailable();
  },
};
