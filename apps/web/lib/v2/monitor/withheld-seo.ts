/**
 * The change rows an alert or a weekly summary may name (S-631): a move to or from a Technical SEO
 * grade refused for `crawl_refused` is left out, as the account screens leave it out
 * (`withoutWithheldSeo`). The two checks of each such row are read here, since a row names the check
 * its own family was compared with, which is not always the check before.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Change } from '@crawlmouse/types/v2';
import { withoutWithheldSeo, type SeoStanding } from '../view/listed-changes';
import { inLists, pagedRows } from './paged';

type Row = Pick<
  Change,
  'subject' | 'kind' | 'grade_deltas' | 'summary' | 'check_id' | 'previous_check_id'
>;

export async function shownChanges<C extends Row>(
  sb: SupabaseClient,
  changes: readonly C[],
): Promise<C[]> {
  const ids = new Set(
    changes
      .filter((c) => c.grade_deltas.some((g) => g.grade === 'technical_seo'))
      .flatMap((c) => [c.check_id, c.previous_check_id])
      .filter((id) => id !== null),
  );
  const checks: SeoStanding[] = [];
  for (const list of inLists([...ids])) {
    checks.push(
      ...(await pagedRows<SeoStanding>('checks', (from, to) =>
        sb.from('checks').select('id, technical_seo').in('id', list).order('id').range(from, to),
      )),
    );
  }
  return withoutWithheldSeo(changes, checks);
}
