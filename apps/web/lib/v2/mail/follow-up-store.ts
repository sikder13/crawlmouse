/**
 * Who is waiting for a day-2 follow-up (issue #529), over the service-role client. An address left on
 * an audit nobody keeps goes with that audit, before day 2, so it waits in `waitlist`: a table no
 * client role reads, whose rows the erasure deletes by address. A follow-up's row has the source
 * `day2:<check id>`, which sets it apart from the developer list's, and is removed once it is handled.
 * No method logs an address, and an error names the call and Postgres's code only.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

const SOURCE = 'day2:';
const sourceOf = (checkId: string): string => `${SOURCE}${checkId}`;

/** A row still here this long after it was made belongs to a run that was lost: the purge deletes it. */
export const FOLLOW_UP_KEEP_DAYS = 7;

/** The check a follow-up is about, as it stands when it is read. */
export interface FollowUpCheck {
  status: string;
  host: string;
  /** Null for a site no account keeps. */
  accountId: string | null;
  /** The site was removed from its account. */
  removed: boolean;
  /** The account is deleted or marked for deletion. */
  marked: boolean;
}

export interface FollowUpStore {
  /** Stores the address for the check's follow-up, in place of one left for it before. */
  enroll(checkId: string, email: string): Promise<void>;
  /** The address waiting for the check's follow-up; null when there is none. */
  address(checkId: string): Promise<string | null>;
  remove(checkId: string): Promise<void>;
  /** Null once the check was deleted. */
  check(checkId: string): Promise<FollowUpCheck | null>;
  /** Deletes the rows made more than FOLLOW_UP_KEEP_DAYS before `now`; the count. */
  purge(now: Date): Promise<number>;
}

const fail = (what: string, error: { code?: string }): never => {
  throw new Error(`follow-up store: ${what}: ${error.code ?? 'error'}`);
};

const CheckRow = z.object({ status: z.string(), site_id: z.string() });
const SiteRow = z.object({
  host: z.string(),
  account_id: z.string().nullable(),
  removed_at: z.string().nullable(),
});
const MarkRow = z.object({
  deleted_at: z.string().nullable(),
  deletion_confirmed_at: z.string().nullable(),
});

export function supabaseFollowUpStore(sb: SupabaseClient): FollowUpStore {
  return {
    async enroll(checkId, email) {
      const source = sourceOf(checkId);
      const old = await sb.from('waitlist').delete().eq('source', source).neq('email', email);
      if (old.error) fail('waitlist delete', old.error);
      const r = await sb.from('waitlist').insert({ email, source });
      // 23505: this address is already waiting for this check's follow-up.
      if (r.error && r.error.code !== '23505') fail('waitlist insert', r.error);
    },

    async address(checkId) {
      const r = await sb
        .from('waitlist')
        .select('email')
        .eq('source', sourceOf(checkId))
        .order('created_at', { ascending: false })
        .limit(1);
      if (r.error) fail('waitlist', r.error);
      return z.array(z.object({ email: z.string() })).parse(r.data ?? [])[0]?.email ?? null;
    },

    async remove(checkId) {
      const r = await sb.from('waitlist').delete().eq('source', sourceOf(checkId));
      if (r.error) fail('waitlist delete', r.error);
    },

    async check(checkId) {
      const c = await sb.from('checks').select('status, site_id').eq('id', checkId).maybeSingle();
      if (c.error) fail('checks', c.error);
      if (c.data === null) return null;
      const check = CheckRow.parse(c.data);
      const s = await sb
        .from('sites')
        .select('host, account_id, removed_at')
        .eq('id', check.site_id)
        .maybeSingle();
      if (s.error) fail('sites', s.error);
      if (s.data === null) return null;
      const site = SiteRow.parse(s.data);
      let marked = false;
      if (site.account_id !== null) {
        const a = await sb
          .from('accounts')
          .select('deleted_at, deletion_confirmed_at')
          .eq('id', site.account_id)
          .maybeSingle();
        if (a.error) fail('accounts', a.error);
        const account = MarkRow.nullable().parse(a.data);
        marked =
          account === null || account.deleted_at !== null || account.deletion_confirmed_at !== null;
      }
      return {
        status: check.status,
        host: site.host,
        accountId: site.account_id,
        removed: site.removed_at !== null,
        marked,
      };
    },

    async purge(now) {
      const before = new Date(now.getTime() - FOLLOW_UP_KEEP_DAYS * 86_400_000).toISOString();
      const r = await sb
        .from('waitlist')
        .delete()
        .like('source', `${SOURCE}%`)
        .lt('created_at', before)
        .select('id');
      if (r.error) fail('waitlist purge', r.error);
      return (r.data ?? []).length;
    },
  };
}
