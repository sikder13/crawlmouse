import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { incidentPageServed, openStoredIncident } from '@/lib/v2/monitor/incident-page';
import { incidentSwitches } from '@/lib/v2/sprint-flags';

/**
 * The refusal of a stored incident's page (issue #717): a 404 for an incident the caller may not open.
 * The page makes the same check again, from the same read. With the incident switches off for the
 * caller there is nothing stored to refuse, and the page decides as before.
 *
 * A signed-out caller is left to the page, which sends them to sign in: a layout is not given the
 * address's `?confirm=`, so a redirect here would lose it. With V2_MONITORING_UI at `preview` they are
 * nobody it is on for, and get the 404. An incident of another of the caller's accounts is left to the
 * page for the same reason: it sends them to switch to that account (issue #803).
 *
 * No `loading.tsx` wraps this layout or the page (issue #733): the list's own is in `(list)/`, and this
 * folder has none. So nothing is sent before the page has decided either, and what it refuses alone,
 * an id the sample does not hold and a signed-out caller, is answered with its own status too.
 */
export default async function IncidentLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  if (!checksPublicEnabled()) return notFound();
  if (!(await incidentPageServed())) return notFound();
  if (incidentSwitches(process.env) === 'off') return children;
  const { id } = await params;
  if ((await openStoredIncident(id)).stored === null) return notFound();
  return children;
}
