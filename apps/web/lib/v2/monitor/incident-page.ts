/**
 * What `/alerts/[id]` opens for the request being served (issue #717): the viewer, and the stored
 * incident the address names. The page and its layout both ask, and React's `cache` answers the
 * second one from the first within a request. It writes nothing.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cache } from 'react';
import { supabaseAdmin } from '../../supabase/admin';
import { sessionUser } from '../../supabase/session-user';
import { loadViewer, type ViewerResult } from '../account/viewer';
import { monitoringUiOn, monitoringUiPerUser } from '../sprint-switch';
import { readIncidentForPage, type IncidentPageRead } from './incident-state';
import { incidentsOpenTo } from './incident-state-switch';

/**
 * Whether V2_MONITORING_UI serves the page to this request's caller. Who that is, is read only where
 * the answer depends on it, at `preview`: the session's user, asked once a request and no table read.
 * A signed-out caller is nobody listed, so at `preview` the page is not served to them.
 */
export async function incidentPageServed(): Promise<boolean> {
  return monitoringUiOn(monitoringUiPerUser() ? ((await sessionUser()).user?.id ?? null) : null);
}

/**
 * The stored incident `id` names, as this signed-in caller may open it, whichever of their accounts it
 * is of: `session` gives their own client, which decides. Null when it is not theirs to open;
 * undefined, with no client asked for, when the incident switches are off for them.
 */
export async function readIncidentAs(
  userId: string,
  session: () => Promise<SupabaseClient>,
  id: string,
): Promise<IncidentPageRead | null | undefined> {
  if (!incidentsOpenTo(process.env, userId)) return undefined;
  return readIncidentForPage(
    { session: await session(), admin: supabaseAdmin(), env: process.env, now: new Date() },
    userId,
    id,
  );
}

export interface IncidentOpened {
  result: ViewerResult;
  /**
   * The stored incident; null when it is not the viewer's to open: no such id, a malformed one, or a
   * site outside their seats. Undefined when nothing was asked (nobody is signed in, they have no
   * account, or the incident switches are off for them), and when a caller who acts in no account yet
   * may not open it.
   */
  stored: IncidentPageRead | null | undefined;
  /**
   * The incident's account, when `stored` is of an account other than the one the caller acts in: they
   * switch to it before the incident is shown (issue #803). Null otherwise.
   */
  switchTo: string | null;
}

export const openStoredIncident = cache(async (id: string): Promise<IncidentOpened> => {
  const result = await loadViewer();
  if (result.kind !== 'viewer' && result.kind !== 'ambiguous')
    return { result, stored: undefined, switchTo: null };
  const [userId, actingIn] =
    result.kind === 'viewer'
      ? [result.viewer.userId, result.viewer.account.id]
      : [result.userId, null];
  const read = await readIncidentAs(userId, async () => (await sessionUser()).session, id);
  if (read && read.site.accountId !== actingIn)
    return { result, stored: read, switchTo: read.site.accountId };
  return { result, stored: actingIn === null ? undefined : read, switchTo: null };
});
