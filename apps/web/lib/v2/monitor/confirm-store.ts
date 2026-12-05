/**
 * Owner rule R4: the second read's reads, over the service-role client. It reads only; the read
 * itself is stored nowhere.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { ChangeSubjectSchema } from '@crawlmouse/types/v2';
import { z } from 'zod';
import type { ConfirmChange } from './confirm';
import type { ConfirmStore } from './confirm-work';
import { supabaseSentinelStore } from './sentinel-store';

const fail = (what: string, error: { code?: string; message: string }): never => {
  throw new Error(`confirm store: ${what}: ${error.code ?? ''} ${error.message}`);
};

const ChangeRow = z.object({
  id: z.string(),
  subject: ChangeSubjectSchema,
  ua: z.string().nullable(),
  where: z.string(),
});

export function supabaseConfirmStore(sb: SupabaseClient): ConfirmStore {
  const sentinel = supabaseSentinelStore(sb);
  return {
    async target(checkId) {
      const check = await sb
        .from('checks')
        .select('site_id, diff_inputs, sites(host)')
        .eq('id', checkId)
        .maybeSingle();
      if (check.error) fail('reading the check', check.error);
      if (!check.data) return null;
      const row = check.data as {
        site_id: string;
        diff_inputs: { robots_txt?: unknown } | null;
        sites: { host: string } | { host: string }[] | null;
      };
      const site = Array.isArray(row.sites) ? row.sites[0] : row.sites;
      if (!site) return null;
      const robots = row.diff_inputs?.robots_txt;
      return {
        siteId: row.site_id,
        host: site.host,
        robotsTxt: typeof robots === 'string' ? robots : null,
        tests: await sentinel.testsOf(checkId),
      };
    },

    async changes(checkId, ids): Promise<ConfirmChange[]> {
      if (ids.length === 0) return [];
      const rows = await sb
        .from('changes')
        .select('id, subject, ua, where')
        .eq('check_id', checkId)
        .in('id', [...ids]);
      if (rows.error) fail('reading changes', rows.error);
      return z.array(ChangeRow).parse(rows.data ?? []);
    },
  };
}
