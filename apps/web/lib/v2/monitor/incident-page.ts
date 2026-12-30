/**
 * What `/alerts/[id]` opens for the request being served (issue #717): the viewer, and the stored
 * incident the address names. The page and its layout both ask, and React's `cache` answers the
 * second one from the first within a request. It writes nothing.
 */
import 'server-only';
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

export interface IncidentOpened {
  result: ViewerResult;
  /**
   * The stored incident; null when it is not the viewer's to open: no such id, a malformed one, a site
   * outside their seat, or one of an account other than the one they act in. Undefined when nothing was
   * asked: there is no viewer, or the incident switches are off for them.
   */
  stored: IncidentPageRead | null | undefined;
}

export const openStoredIncident = cache(async (id: string): Promise<IncidentOpened> => {
  const result = await loadViewer();
  if (result.kind !== 'viewer') return { result, stored: undefined };
  const { userId, account } = result.viewer;
  if (!incidentsOpenTo(process.env, userId)) return { result, stored: undefined };
  const read = await readIncidentForPage(
    {
      session: (await sessionUser()).session,
      admin: supabaseAdmin(),
      env: process.env,
      now: new Date(),
    },
    userId,
    id,
  );
  return { result, stored: read?.site.accountId === account.id ? read : null };
});
