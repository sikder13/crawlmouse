/**
 * `PublicCheckDeps` and the viewer for a request (CC-22b D3), for the audit pages.
 *
 * The check, its site and its rows are read through the service role, after `readableCheck` has
 * decided the viewer may read them. Membership is asked through the caller's own session, so the
 * database's row-level policy on `sites` (`is_member_for_site`) answers it. The plan is read from
 * the account's row through the service role, which `loadCheckFor` asks for a kept check only, after
 * the membership answer.
 */
import 'server-only';
import { after } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../../supabase/admin';
import { sessionUser } from '../../supabase/session-user';
import { supabaseEvidenceStore } from './evidence';
import { keepLinksHeld } from './keep-held';
import { supabaseCheckReader } from './load';
import { effectiveTier } from '../../entitlement-v2';
import { ACCOUNT_CLOCK_COLUMNS, clockFromAccountRow } from './load-for';
import type { PublicCheckDeps, Viewer } from './public';

export interface RequestAccess {
  deps: PublicCheckDeps;
  viewer: Viewer;
}

/**
 * `isMember` for one request: whether `userId` is a member of the site, asked through that
 * request's own session client so the `sites` row-level policy answers. A user id other than the
 * session's own is refused without a read; a database error is thrown, not answered as "no".
 * The audit pages and the check routes (stream, notify, cancel) build theirs here;
 * `public-deps.test.ts` runs it as a member, a stranger and a visitor.
 */
export function sessionMembership(
  session: Pick<SupabaseClient, 'from'>,
  sessionUserId: string | null,
): PublicCheckDeps['isMember'] {
  return async (siteId, userId) => {
    if (userId !== sessionUserId) return false;
    const { data: rows, error } = await session.from('sites').select('id').eq('id', siteId);
    if (error) throw new Error(`public check: reading the site as its member: ${error.code}`);
    return rows.length === 1;
  };
}

/**
 * The deps and the viewer of the request being served: one session client answers both, and a server
 * render asks the Auth server once for this and its other readers (`sessionUser`). A list that fits
 * its first page is read in one call (`counted`, load.ts).
 */
export async function requestAccess(): Promise<RequestAccess> {
  const { session, user } = await sessionUser();
  const admin = supabaseAdmin();
  const viewer: Viewer = { userId: user?.id ?? null };
  const now = () => Date.now();
  return {
    viewer,
    deps: {
      read: supabaseCheckReader(admin, { counted: true }),
      evidence: supabaseEvidenceStore(admin),
      now,
      isMember: sessionMembership(session, viewer.userId),
      // After the response, so a page never waits on it (keep-held.ts says why it is safe).
      keepHeld: (checkId, count) => after(() => keepLinksHeld(admin, checkId, count)),
      async planOf(accountId) {
        const { data: row, error } = await admin
          .from('accounts')
          .select(ACCOUNT_CLOCK_COLUMNS)
          .eq('id', accountId)
          .maybeSingle();
        if (error) throw new Error(`public check: reading the account's plan: ${error.code}`);
        if (!row) throw new Error("public check: the site's account was not found");
        return effectiveTier(clockFromAccountRow(row as Record<string, unknown>), new Date(now()));
      },
    },
  };
}
