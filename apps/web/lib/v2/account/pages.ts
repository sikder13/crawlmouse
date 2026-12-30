/**
 * What the live account pages read (CC-26b D8): the viewer, then the records of the account a page
 * shows. The pages render the same screens as the previews, from these.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { instant, type Fix, type FixEvent } from '@crawlmouse/types/v2';
import type { Tier } from '../../entitlement-v2';
import { supabaseAdmin } from '../../supabase/admin';
import { onFixPage, pageShown } from '../fix-page';
import { supabaseCheckReader } from '../pipeline/load';
import { resultChecks, viewAt, type AccountDataset, type Viewer } from '../view/account';
import { checksKnownTo, type KnownFixes } from '../view/client-before-after';
import { todo } from '../view/site';
import { loadAccountDataset } from './dataset';
import {
  countFirstSeenBy,
  fixesById,
  measuredEvents,
  withPackets,
  type FixesAsked,
} from './fix-rows';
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
 * What the before-and-after page (issue #541) needs of a site whose fixes the account's read did not
 * hold whole: how many fixes each of its two checks knew of, counted by the database, and the fixes a
 * check verified by the latest one, which the page lists. The open fixes are not read here: the
 * account's read holds the page of them that is shown. A site read whole needs neither, and one the
 * viewer's records do not hold reads nothing.
 */
export async function withComparedFixes(
  { d, viewer }: AccountRead,
  siteId: string,
): Promise<{ d: AccountDataset; known?: KnownFixes }> {
  if (!d.fixesLeftOut?.[siteId]) return { d };
  const v = viewAt(d, viewer);
  const results = resultChecks(v, siteId);
  const [before, latest] = [results[0], results.at(-1)];
  if (!before || !latest) return { d };
  const admin = supabaseAdmin();
  const records = supabaseCheckReader(admin);
  const [knownBefore, knownLatest, events] = await Promise.all([
    countFirstSeenBy(admin, siteId, checksKnownTo(v.d, before)),
    countFirstSeenBy(admin, siteId, checksKnownTo(v.d, latest)),
    measuredEvents(
      records,
      results.map((c) => c.id),
    ),
  ]);
  const last = new Map<string, FixEvent['kind']>();
  const end = instant(latest.finished_at!);
  for (const e of [...events].sort((a, b) => instant(a.at) - instant(b.at)))
    if (instant(e.at) <= end) last.set(e.fix_id, e.kind);
  // A fix the records hold came with its whole history (`accountFixes`).
  const held = new Set(d.fixes.map((f) => f.id));
  const fixes = await fixesById(
    records,
    [...last].filter(([id, kind]) => kind === 'verified' && !held.has(id)).map(([id]) => id),
  );
  const added = new Set(fixes.map((f) => f.id));
  return {
    d: {
      ...d,
      fixes: [...d.fixes, ...fixes],
      fix_events: [...d.fix_events, ...events.filter((e) => added.has(e.fix_id))],
    },
    known: { before: knownBefore, latest: knownLatest },
  };
}

/**
 * The live site a page opens, read with the caller's client: null for a site that does not exist,
 * one removed, or one on an account the caller has no active seat on (row security hides it).
 * Otherwise the site's account and the caller's seat there, with the account's tier at `now` and
 * whether the site is a staging copy, from the same rows.
 */
export async function siteOfCaller(
  session: SupabaseClient,
  userId: string,
  siteId: string,
  now: Date,
): Promise<{ accountId: string; seatId: string; tier: Tier; staging: boolean } | null> {
  const site = await session
    .from('sites')
    .select('id, account_id, staging_of_site_id')
    .eq('id', siteId)
    .is('removed_at', null)
    .maybeSingle();
  if (site.error) throw new Error(`site page: sites read failed: ${site.error.message}`);
  const row = site.data as { account_id: string | null; staging_of_site_id: string | null } | null;
  if (!row?.account_id) return null;
  const accountId = row.account_id;
  const entitlement = await readEntitlement(session, accountId, now);
  if (entitlement === null) return null;
  const seat = await session
    .from('seats')
    .select('id')
    .eq('account_id', accountId)
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle();
  if (seat.error) throw new Error(`site page: seats read failed: ${seat.error.message}`);
  const seatId = (seat.data as { id: string } | null)?.id;
  if (!seatId) return null;
  return { accountId, seatId, tier: entitlement.tier, staging: row.staging_of_site_id !== null };
}
