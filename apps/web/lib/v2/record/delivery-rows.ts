/**
 * Where `readDeliveries` gets its rows (issue #662): `public.incident_deliveries` over the service-role
 * client, for one account. It answers no row while either sprint switch is off for the account, and
 * none of another account's.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { incidentsOn } from '../monitor/incidents-store';
import { pagedRows } from '../monitor/paged';
import { DELIVERY_COLUMNS, deliveryFromRow, type DeliveryRows } from './read-deliveries';

export function supabaseDeliveryRows(
  env: Readonly<Record<string, string | undefined>>,
  sb: SupabaseClient,
  accountId: string,
): DeliveryRows {
  return {
    async rows({ siteId, incidentId }) {
      if (!(await incidentsOn(env, sb, accountId))) return [];
      const rows = await pagedRows<Record<string, unknown>>('reading deliveries', (from, to) => {
        const ofSite = sb
          .from('incident_deliveries')
          .select(DELIVERY_COLUMNS)
          .eq('account_id', accountId)
          .eq('site_id', siteId);
        return (incidentId === undefined ? ofSite : ofSite.eq('incident_id', incidentId))
          .order('created_at')
          .order('id')
          .range(from, to);
      });
      return rows.map(deliveryFromRow);
    },
  };
}
