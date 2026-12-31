/**
 * A kept site's deploy hook (issue #763): one `deploy_hooks` row, and the private address a deploy
 * posts to, `/api/hooks/deploy/<site id>.<token>`. The token is random and only its sha256 is stored,
 * so the address is shown when the hook is created or rotated and cannot be read back.
 *
 * A staging site's hook is another thing (deploy-hook.ts): it is signed, not stored, and its signature
 * is 32 characters where a token is 43, so no address is read as both.
 *
 * Rows go through the client they are given: the caller's session to show a hook, the service role to
 * write one or to find one by its token. No error here quotes a row, which can hold the hash.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { DEPLOY_BUCKET_S } from '../pipeline/deploy-bucket';
import { readBody } from './route';
import { hashToken, isToken, newToken } from './tokens';

/** How long after a deploy its site is looked at. */
export const LOOK_DELAY_MS = 2 * 60 * 1000;
/** How long calls that name one deploy are that deploy's, as a staging site's hook counts them. */
export const SAME_DEPLOY_MS = DEPLOY_BUCKET_S * 1000;

const UNIQUE_VIOLATION = '23505';

type DbError = { code?: string } | null;
const check = (what: string, error: DbError): void => {
  if (error) throw new Error(`site deploy hook: ${what}: ${error.code ?? 'error'}`);
};

/** The site id and token an address holds, or null for one that is not a kept site's hook's shape. */
export function parseSiteHook(param: string): { siteId: string; token: string } | null {
  const m = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.(.+)$/.exec(param);
  return m && isToken(m[2]) ? { siteId: m[1]!, token: m[2]! } : null;
}

export const siteHookPath = (siteId: string, token: string): string =>
  `/api/hooks/deploy/${siteId}.${token}`;

/** What creating or rotating a hook takes. */
export const HookInputSchema = z.strictObject({
  label: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\p{Cc}\p{Cs}]*$/u)
    .optional(),
});

/** What may be shown of a hook. Its token and the token's hash are not here. */
export interface SiteHookView {
  siteId: string;
  host: string;
  label: string | null;
}

/** `deploy_hooks.provider`, every value the table takes. */
const PROVIDERS = ['vercel', 'netlify', 'cloudflare', 'github', 'generic'] as const;

const Shown = z.object({
  id: z.string(),
  provider: z.enum(PROVIDERS),
  label: z.string().nullable(),
});
export type ShownHook = z.infer<typeof Shown>;

/** The site's hook in force, or null. */
export async function siteHook(sb: SupabaseClient, siteId: string): Promise<ShownHook | null> {
  const { data, error } = await sb
    .from('deploy_hooks')
    .select('id, provider, label')
    .eq('site_id', siteId)
    .is('revoked_at', null)
    .maybeSingle();
  check('reading a hook', error);
  return data === null ? null : Shown.parse(data);
}

/**
 * Stores a new hook and answers its token, which is nowhere else; null when the site has a hook in
 * force, which `deploy_hooks_site_active_uq` decides.
 */
export async function createSiteHook(
  admin: SupabaseClient,
  siteId: string,
  hook: Pick<ShownHook, 'provider' | 'label'>,
): Promise<string | null> {
  const token = newToken();
  const { error } = await admin.from('deploy_hooks').insert({
    site_id: siteId,
    token_hash: hashToken(token),
    provider: hook.provider,
    label: hook.label,
  });
  if (error?.code === UNIQUE_VIOLATION) return null;
  check('storing a hook', error);
  return token;
}

/** Ends a hook; false when it had already ended. */
export async function revokeSiteHook(
  admin: SupabaseClient,
  hookId: string,
  now: Date,
): Promise<boolean> {
  const { data, error } = await admin
    .from('deploy_hooks')
    .update({ revoked_at: now.toISOString() })
    .eq('id', hookId)
    .is('revoked_at', null)
    .select('id');
  check('ending a hook', error);
  return (data as unknown[]).length > 0;
}

const Called = z.object({
  id: z.string(),
  site_id: z.string(),
  fire_count: z.number().int(),
  last_fired_at: z.coerce.date().nullable(),
  last_deploy_ref: z.string().nullable(),
});
export type CalledHook = z.infer<typeof Called>;

/** The hook in force that a token opens, or null: an ended hook and an unknown token are the same. */
export async function hookOfToken(
  admin: SupabaseClient,
  token: string,
): Promise<CalledHook | null> {
  const { data, error } = await admin
    .from('deploy_hooks')
    .select('id, site_id, fire_count, last_fired_at, last_deploy_ref')
    .eq('token_hash', hashToken(token))
    .is('revoked_at', null)
    .maybeSingle();
  check('finding a hook', error);
  return data === null ? null : Called.parse(data);
}

const REF = /^[^\p{Cc}\p{Cs}]{1,200}$/u;

/**
 * The deploy a call names, its body's `deploy_ref`, or null. A name the column cannot hold (not text,
 * empty, over 200 characters) is ignored, as is a body that cannot be read: a provider posts a body of
 * its own, and its deploy is still looked at. No other field is read.
 */
export async function readDeployRef(req: Request): Promise<string | null> {
  const ref = (await readBody(req))?.fields.deploy_ref;
  return typeof ref === 'string' && REF.test(ref) ? ref : null;
}

/** Tries at counting a call before giving up on a hook that others keep calling. */
const TRIES = 5;

/**
 * Counts a call and answers when its deploy was first announced, or null when the hook ended meanwhile.
 * A call that names the deploy the hook last heard of, within SAME_DEPLOY_MS, is that deploy again, and
 * is answered with the first call's time. Calls that name none cannot be told apart, so they are one
 * deploy only until its look starts: after that, a further one may be new.
 */
export async function deployAnnounced(
  admin: SupabaseClient,
  token: string,
  first: CalledHook,
  ref: string | null,
  now: Date,
): Promise<Date | null> {
  let hook: CalledHook | null = first;
  for (let i = 0; i < TRIES && hook !== null; i += 1) {
    const { last_fired_at: last, fire_count: count } = hook;
    const window = ref === null ? LOOK_DELAY_MS : SAME_DEPLOY_MS;
    if (last !== null && hook.last_deploy_ref === ref && now.getTime() - last.getTime() < window) {
      return last;
    }
    const { data, error } = await admin
      .from('deploy_hooks')
      .update({ last_fired_at: now.toISOString(), last_deploy_ref: ref, fire_count: count + 1 })
      .eq('id', hook.id)
      .eq('fire_count', count)
      .is('revoked_at', null)
      .select('id');
    check('counting a call', error);
    if ((data as unknown[]).length > 0) return now;
    // Another call was counted first, perhaps for this deploy, or the hook ended.
    hook = await hookOfToken(admin, token);
  }
  if (hook === null) return null;
  throw new Error('site deploy hook: counting a call: others kept counting first');
}
