import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { checksPublicEnabled, monitoringUiEnabled } from '@/lib/auth/flags';
import { openStoredIncident } from '@/lib/v2/monitor/incident-page';
import { incidentSwitches } from '@/lib/v2/sprint-flags';

/**
 * The refusal of a stored incident's page (issue #717): a 404 for an incident the caller may not open.
 * The page makes the same check again, from the same read. With the incident switches off for the
 * caller there is nothing stored to refuse, and the page decides as before.
 *
 * A signed-out caller is left to the page, which sends them to sign in: a layout is not given the
 * address's `?confirm=`, so a redirect here would lose it.
 *
 * `loading.tsx` in the folder above wraps this layout, so its skeleton may be sent with a 200 before
 * the refusal.
 */
export default async function IncidentLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  if (!checksPublicEnabled()) return notFound();
  if (!monitoringUiEnabled()) return notFound();
  if (incidentSwitches(process.env) === 'off') return children;
  const { id } = await params;
  if ((await openStoredIncident(id)).stored === null) return notFound();
  return children;
}
