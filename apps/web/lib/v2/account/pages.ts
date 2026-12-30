/**
 * What the live account pages read (CC-26b D8): the viewer, then the records of the account a page
 * shows. The pages render the same screens as the previews, from these.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cache } from 'react';
import { instant, type Fix, type FixEvent } from '@crawlmouse/types/v2';
import { supabaseAdmin } from '../../supabase/admin';
import { onFixPage, pageShown, pageWithin, type OpenState } from '../fix-page';
import { supabaseCheckReader } from '../pipeline/load';
import { resultChecks, viewAt, type AccountDataset, type Viewer } from '../view/account';
import { checksKnownTo, type KnownFixes } from '../view/client-before-after';
import { todo } from '../view/site';
import { loadAccountDataset } from './dataset';
import {
  countFirstSeenBy,
  countLiveByState,
  eventsOfFixes,
  fixesById,
  livePage,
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
 * check verified by the latest one, which the page lists. Where the open fixes fill more than one page
 * it also has how many are in each state, for the filter. The page of open fixes is in the account's
 * read already, unless the address asks for one state (`state`) or for a page past the last (the last
 * is shown): that page is read here. A site read whole needs none of these, and one the viewer's
 * records do not hold reads nothing.
 */
export async function withComparedFixes(
  { d, viewer }: AccountRead,
  siteId: string,
  { page = 1, state = null }: { page?: number; state?: OpenState | null } = {},
): Promise<{ d: AccountDataset; known?: KnownFixes }> {
  const leftOut = d.fixesLeftOut?.[siteId];
  if (!leftOut) return { d };
  const v = viewAt(d, viewer);
  const results = resultChecks(v, siteId);
  const [before, latest] = [results[0], results.at(-1)];
  if (!before || !latest) return { d };
  const admin = supabaseAdmin();
  const records = supabaseCheckReader(admin);
  const { live } = leftOut;
  const [knownBefore, knownLatest, events, states] = await Promise.all([
    countFirstSeenBy(admin, siteId, checksKnownTo(v.d, before)),
    countFirstSeenBy(admin, siteId, checksKnownTo(v.d, latest)),
    measuredEvents(
      records,
      results.map((c) => c.id),
    ),
    live === null ? undefined : countLiveByState(admin, siteId),
  ]);
  const last = new Map<string, FixEvent['kind']>();
  const end = instant(latest.finished_at!);
  for (const e of [...events].sort((a, b) => instant(a.at) - instant(b.at)))
    if (instant(e.at) <= end) last.set(e.fix_id, e.kind);
  // A fix the records hold came with its whole history (`accountFixes`), and so do those listed.
  const inRead = new Set(d.fixes.map((f) => f.id));
  const shown = live === null || !states ? page : pageWithin(page, state ? states[state] : live);
  const listed =
    live !== null && (state !== null || shown !== page)
      ? await livePage(admin, siteId, shown, state)
      : [];
  const further = listed.filter((f) => !inRead.has(f.id));
  const held = new Set([...inRead, ...further.map((f) => f.id)]);
  const [fixes, history] = await Promise.all([
    fixesById(
      records,
      [...last].filter(([id, kind]) => kind === 'verified' && !held.has(id)).map(([id]) => id),
    ),
    eventsOfFixes(
      records,
      further.filter((f) => f.status !== 'open'),
    ),
  ]);
  const added = new Set(fixes.map((f) => f.id));
  return {
    d: {
      ...d,
      fixes: [...d.fixes, ...further, ...fixes],
      fix_events: [...d.fix_events, ...history, ...events.filter((e) => added.has(e.fix_id))],
    },
    known: {
      before: knownBefore,
      latest: knownLatest,
      ...(states ? { states } : {}),
      ...(state ? { listed: new Set(listed.map((f) => f.id)) } : {}),
    },
  };
}

/**
 * The live site a page opens, read with the caller's client: null for a site that does not exist,
 * one removed, or one on an account the caller has no active seat on (row security hides it).
 * Otherwise the site's account and the caller's seat there. The site's layout and its page both ask,
 * and share one read within a server render, for the same client, caller and site.
 */
export const siteOfCaller = cache(
  async (
    session: SupabaseClient,
    userId: string,
    siteId: string,
  ): Promise<{ accountId: string; seatId: string } | null> => {
    const site = await session
      .from('sites')
      .select('id, account_id')
      .eq('id', siteId)
      .is('removed_at', null)
      .maybeSingle();
    if (site.error) throw new Error(`site page: sites read failed: ${site.error.message}`);
    const accountId = (site.data as { account_id: string | null } | null)?.account_id;
    if (!accountId) return null;
    // Whether the account is there for this caller; the time decides its tier, which is not read here.
    if ((await readEntitlement(session, accountId, new Date())) === null) return null;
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
  },
);
