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
  /** Whether it is sent the message that an incident is over. */
  include_recovery: boolean;
}

export const viewOf = (
  d: Pick<
    WebhookDestination,
    'url_host' | 'url_last4' | 'label' | 'enabled' | 'include_recovery' | 'consecutive_failures'
  >,
): WebhookView => ({
  url_host: d.url_host,
  url_last4: d.url_last4,
  label: d.label,
  status: !d.enabled ? 'off' : d.consecutive_failures > 0 ? 'failing' : 'on',
  include_recovery: d.include_recovery,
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
  | { ok: true; created: boolean; webhook: WebhookView; signingSecret: string | null }
  | { ok: false; why: 'url_needed' }
  | { ok: false; why: 'url_refused'; reason: UrlRefusal };

export interface SaveDeps {
  store: Pick<WebhookStore, 'destinations'>;
  vault: WebhookVault;
  resolveHost: ResolveHost;
}

/** Whether the request asks for a new signing secret and changes nothing else. */
const onlyRotates = ({ siteId: _s, destinationId: _d, rotateSecret, ...rest }: SaveInput) =>
  rotateSecret === true && Object.keys(rest).length === 0;

/**
 * Whether a save made at the same moment has already put another secret in place of this one. A webhook
 * that is off cannot be read, and a failed read says nothing: both answer false, since the secret is
 * shown now or not at all.
 */
async function replaced(vault: WebhookVault, accountId: string, id: string, secret: string) {
  try {
    const stored = await vault.read(accountId, id);
    return stored !== null && stored.signingSecret !== secret;
  } catch {
    return false;
  }
}

/**
 * Creates the scope's destination, or changes the one it has; `found` is what the caller read. The URL
 * is checked and its host resolved before anything is written. A field the request leaves out goes to
 * the database as null, which keeps the stored value; the label alone is always needed.
 * `signingSecret` is the new one after a creation or a rotation, else null.
 */
export async function saveWebhook(
  deps: SaveDeps,
  scope: { accountId: string; siteId: string | null },
  found: WebhookDestination | null,
  input: SaveInput,
): Promise<SaveOutcome> {
  if (found === null && input.url === undefined) return { ok: false, why: 'url_needed' };
  if (found !== null && onlyRotates(input)) {
    const signingSecret = newSigningSecret();
    await deps.vault.rotate(scope.accountId, found.id, signingSecret);
    return { ok: true, created: false, webhook: viewOf(found), signingSecret };
  }
  let url: { value: string; host: string } | null = null;
  if (input.url !== undefined) {
    const checked = checkWebhookUrl(input.url);
    if (!checked.ok) return { ok: false, why: 'url_refused', reason: checked.reason };
    const refused = await deps.resolveHost(checked.url);
    if (refused !== null) return { ok: false, why: 'url_refused', reason: refused };
    const host = new URL(checked.url).hostname.replace(/\.+$/, '');
    url = { value: checked.url, host };
  }
  // Resolving the host takes a while, and another save may have made the destination meanwhile. Read
  // again, that one keeps its secret.
  const current =
    found ??
    (await deps.store.destinations(scope.accountId)).find((d) => d.site_id === scope.siteId) ??
    null;
  const secret = current === null || input.rotateSecret ? newSigningSecret() : null;

  const saved = await deps.vault.save({
    ...scope,
    destinationId: current?.id ?? null,
    label: input.label ?? current?.label ?? url!.host.slice(0, 120),
    url: url?.value ?? null,
    signingSecret: secret,
    enabled: input.enabled ?? null,
    minLevel: input.minLevel ?? null,
    includeRecovery: input.includeRecovery ?? null,
  });
  let signingSecret = saved.created || saved.signing_changed ? secret : null;
  // Two first saves can still meet in the database, where the second replaces the first one's secret.
  if (current === null && signingSecret !== null) {
    if (await replaced(deps.vault, scope.accountId, saved.id, signingSecret)) signingSecret = null;
  }
  const consecutive_failures = current?.consecutive_failures ?? 0;
  return {
    ok: true,
    created: saved.created,
    webhook: viewOf({ ...saved, consecutive_failures }),
    signingSecret,
  };
}
