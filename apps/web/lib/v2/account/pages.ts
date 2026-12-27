/**
 * What the live account pages read (CC-26b D8): the viewer, then the records of the account a page
 * shows. The pages render the same screens as the previews, from these.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Fix } from '@crawlmouse/types/v2';
import { supabaseAdmin } from '../../supabase/admin';
import { onFixPage, pageShown } from '../fix-page';
import { supabaseCheckReader } from '../pipeline/load';
import { viewAt, type AccountDataset, type Viewer } from '../view/account';
import { todo } from '../view/site';
import { loadAccountDataset } from './dataset';
import { eventsOfFixes, fixesWithoutPackets, withPackets, type FixesAsked } from './fix-rows';
import { readEntitlement } from './viewer';

export interface AccountRead {
  d: AccountDataset;
  viewer: Viewer;
}

/**
 * `accountId`'s records, read at `now` for the caller sitting on it as `seatId`. Of each site's fixes
 * it reads the first page and those the page names (`accountFixes`): `asked` adds a further page, or
 * every fix a change names.
 */
export async function readAccount(
  session: SupabaseClient,
  accountId: string,
  seatId: string,
  now: Date,
  asked: Pick<FixesAsked, 'page' | 'everyChange'> = {},
): Promise<AccountRead> {
  const admin = supabaseAdmin();
  const d = await loadAccountDataset(
    { session, admin, records: supabaseCheckReader(admin) },
    accountId,
    now,
    asked,
  );
  return { d, viewer: { accountId, seatId, now: now.toISOString() } };
}

/**
 * The records with the packets the site page shows: `siteId`'s fixes still to do, which "Copy all as
 * one prompt" holds, on a plan that opens every packet. A site with more than one page of fixes has
 * the packets of page `page` alone (issue #572). On any other plan the page shows none, and none is
 * read.
 */
export async function withSitePackets(
  { d, viewer }: AccountRead,
  siteId: string,
  page = 1,
): Promise<AccountDataset> {
  if (viewAt(d, viewer).gates.packets !== 'all') return d;
  const live = d.fixesLeftOut?.[siteId]?.live ?? null;
  const shown = (f: Fix) => live === null || onFixPage(f, pageShown(page, live));
  return withPackets(
    supabaseCheckReader(supabaseAdmin()),
    d,
    (f) => f.site_id === siteId && todo(f) && shown(f),
  );
}

/**
 * The records with every fix of `siteId` and its history, for the before-and-after page (issue #541):
 * it counts what two checks held, so a fix the account's read left out would read as a change. A site
 * that was read whole is returned as it is. `siteId` is one the records hold; another reads nothing.
 */
export async function withEveryFix(d: AccountDataset, siteId: string): Promise<AccountDataset> {
  const { [siteId]: left, ...fixesLeftOut } = d.fixesLeftOut ?? {};
  if (!left || !d.sites.some((s) => s.id === siteId)) return d;
  const records = supabaseCheckReader(supabaseAdmin());
  const fixes = await fixesWithoutPackets(records, [siteId]);
  // An open fix has no event (`accountFixes`).
  const events = await eventsOfFixes(
    records,
    fixes.filter((f) => f.status !== 'open'),
  );
  const own = new Set([...d.fixes.filter((f) => f.site_id === siteId), ...fixes].map((f) => f.id));
  return {
    ...d,
    fixes: [...d.fixes.filter((f) => !own.has(f.id)), ...fixes],
    fix_events: [...d.fix_events.filter((e) => !own.has(e.fix_id)), ...events],
    fixesLeftOut,
  };
}

/**
 * The live site a page opens, read with the caller's client: null for a site that does not exist,
 * one removed, or one on an account the caller has no active seat on (row security hides it).
 * Otherwise the site's account and the caller's seat there.
 */
export async function siteOfCaller(
  session: SupabaseClient,
  userId: string,
  siteId: string,
  now: Date,
): Promise<{ accountId: string; seatId: string } | null> {
  const site = await session
    .from('sites')
    .select('id, account_id')
    .eq('id', siteId)
    .is('removed_at', null)
    .maybeSingle();
  if (site.error) throw new Error(`site page: sites read failed: ${site.error.message}`);
  const accountId = (site.data as { account_id: string | null } | null)?.account_id;
  if (!accountId) return null;
  if ((await readEntitlement(session, accountId, now)) === null) return null;
  const seat = await session
    .from('seats')
    .select('id')
    .eq('account_id', accountId)
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle();
  if (seat.error) throw new Error(`site page: seats read failed: ${seat.error.message}`);
  const seatId = (seat.data as { id: string } | null)?.id;
  return seatId ? { accountId, seatId } : null;
}
