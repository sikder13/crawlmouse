/**
 * The outgoing webhook's settings (issue #659): what `/api/integrations/webhook` reads from a request,
 * and what it saves and shows. The route decides who is asking and which site they may name.
 */
import { z } from 'zod';
import { LEVELS } from '../monitor/incidents';
import type { ResolveHost } from '../monitor/webhook-post';
import { newSigningSecret } from '../monitor/webhook-sign';
import type { WebhookDestination, WebhookStore } from '../monitor/webhook-store';
import { checkWebhookUrl, type WebhookUrlRefusal } from '../monitor/webhook-url';
import type { WebhookVault } from '../monitor/webhook-vault';
import { isId } from './route';

const id = () => z.string().refine(isId);
/** A site's own destination, one destination by its id, or with neither the account-wide one. */
const target = { siteId: id().optional(), destinationId: id().optional() };
const oneTarget = (b: { siteId?: string; destinationId?: string }) =>
  b.siteId === undefined || b.destinationId === undefined;

export const TargetSchema = z.strictObject(target).refine(oneTarget);
export type WebhookTarget = z.infer<typeof TargetSchema>;

export const SaveSchema = z
  .strictObject({
    ...target,
    url: z.string().max(4096).optional(),
    label: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^\P{Cc}*$/u)
      .optional(),
    enabled: z.boolean().optional(),
    minLevel: z.enum(LEVELS).optional(),
    includeRecovery: z.boolean().optional(),
    rotateSecret: z.literal(true).optional(),
  })
  .refine(oneTarget)
  .refine(({ siteId: _s, destinationId: _d, ...change }) => Object.keys(change).length > 0);
export type SaveInput = z.infer<typeof SaveSchema>;

/** What a page may show of a destination. The URL, its secret and their Vault ids are not here. */
export interface WebhookView {
  url_host: string;
  url_last4: string;
  label: string;
  /** `failing`: on, and its last attempt failed. */
  status: 'on' | 'off' | 'failing';
}

export const viewOf = (d: WebhookDestination): WebhookView => ({
  url_host: d.url_host,
  url_last4: d.url_last4,
  label: d.label,
  status: !d.enabled ? 'off' : d.consecutive_failures > 0 ? 'failing' : 'on',
});

export type UrlRefusal = WebhookUrlRefusal | 'dns_failed' | 'address_refused';

export const URL_REFUSAL_LINES: Readonly<Record<UrlRefusal, string>> = {
  too_long: 'That address is too long.',
  not_a_url: 'That is not a web address.',
  not_https: 'The address must start with https://.',
  credentials: 'The address cannot hold a user name or password.',
  no_host: 'That address names no host.',
  ip_address: 'Use a host name, not an IP address.',
  local_host: 'That host is not on the public internet.',
  dns_failed: 'We could not find that host. Check the address and try again.',
  address_refused: 'That host is not on the public internet.',
};

export type SaveOutcome =
  | { ok: true; signingSecret: string | null }
  | { ok: false; why: 'url_needed' | 'conflict' | 'gone' }
  | { ok: false; why: 'url_refused'; reason: UrlRefusal };

export interface SaveDeps {
  store: Pick<WebhookStore, 'updateSettings'>;
  vault: Pick<WebhookVault, 'save'>;
  resolveHost: ResolveHost;
  now(): Date;
}

/**
 * Creates the scope's destination, or changes `current`. The URL is checked and its host resolved
 * before anything is written. `signingSecret` is a new one, on creation or rotation, else null.
 */
export async function saveWebhook(
  deps: SaveDeps,
  scope: { accountId: string; siteId: string | null },
  current: WebhookDestination | null,
  input: SaveInput,
): Promise<SaveOutcome> {
  if (current === null && input.url === undefined) return { ok: false, why: 'url_needed' };
  let url: { value: string; host: string; last4: string } | null = null;
  if (input.url !== undefined) {
    const checked = checkWebhookUrl(input.url);
    if (!checked.ok) return { ok: false, why: 'url_refused', reason: checked.reason };
    const refused = await deps.resolveHost(checked.url);
    if (refused !== null) return { ok: false, why: 'url_refused', reason: refused };
    const host = new URL(checked.url).hostname.replace(/\.+$/, '');
    url = { value: checked.url, host, last4: checked.url.slice(-4) };
  }
  const settings = {
    label: input.label ?? current?.label ?? url!.host.slice(0, 120),
    enabled: input.enabled ?? current?.enabled ?? true,
    min_level: input.minLevel ?? current?.min_level ?? 'worth_knowing',
    include_recovery: input.includeRecovery ?? current?.include_recovery ?? true,
  };
  const signingSecret = current === null || input.rotateSecret ? newSigningSecret() : null;
  if (current !== null && url === null && signingSecret === null) {
    const at = deps.now().toISOString();
    const found = await deps.store.updateSettings(scope.accountId, current.id, settings, at);
    return found ? { ok: true, signingSecret: null } : { ok: false, why: 'gone' };
  }
  const saved = await deps.vault.save({
    ...scope,
    destinationId: current?.id ?? null,
    url,
    signingSecret,
    label: settings.label,
    enabled: settings.enabled,
    minLevel: settings.min_level,
    includeRecovery: settings.include_recovery,
  });
  return saved === 'saved' ? { ok: true, signingSecret } : { ok: false, why: 'conflict' };
}
