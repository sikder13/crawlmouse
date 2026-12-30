import type { ReactNode } from 'react';
import { TIMELINE_COPY as COPY } from '../../../../lib/v2/copy/timeline';
import type { TimelineScreenView } from '../../../../lib/v2/view/timeline-screen';
import { HeadlineCard } from '../dashboard-pro/ProDashboardScreen';

/**
 * What the reader is told first: the open incident and the way to it, else how today went.
 * `children` is a place for "Check now", which is not wired yet.
 */
export function TimelineHeadline({
  data: { site, incident, view },
  children,
}: {
  data: Pick<TimelineScreenView, 'site' | 'incident' | 'view'>;
  children?: ReactNode;
}) {
  const head = view?.head ?? COPY.noSite;
  return (
    <HeadlineCard
      h={{
        situation: incident ? 'incident' : (view?.state ?? 'no_site'),
        meta: site?.host ?? COPY.site.label,
        title: incident ? incident.text : head.title,
        // With an incident open, today's own state is still said, under it.
        lead: incident ? head.title : head.body,
        actions: incident
          ? [{ label: COPY.status.openIncident, href: incident.href, primary: true }]
          : [],
        evidence: null,
      }}
    >
      {children}
    </HeadlineCard>
  );
}
