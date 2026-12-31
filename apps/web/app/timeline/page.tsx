import '../../styles/v2/tokens.css';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AccountStateScreen } from '@/components/v2/screens/account/AccountStateScreen';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { ManualLookButton } from '@/components/v2/screens/timeline/ManualLookButton';
import { TimelineScreen } from '@/components/v2/screens/timeline/TimelineScreen';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { loginPath } from '@/lib/auth/login-path';
import { supabaseServer } from '@/lib/supabase/server';
import { readTimeline } from '@/lib/v2/account/timeline-read';
import { loadViewer } from '@/lib/v2/account/viewer';
import { monitoringUiOn } from '@/lib/v2/sprint-switch';
import { noSiteTimeline, TIMELINE_PATH, timelineScreenView } from '@/lib/v2/view/timeline-screen';
import { OpenAtHash } from '../sites/[id]/OpenAtHash';

export const dynamic = 'force-dynamic';

// A signed-in page: never a search result.
export const metadata: Metadata = {
  title: 'Timeline',
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

/**
 * The Timeline of one site (issue #696): `?site=`, or the first site of the account the caller acts
 * in; `?change=` names the change whose day it opens at. A 404 while V2_CHECKS_PUBLIC is off, where V2_MONITORING_UI is off for the caller, and for an
 * address that names no live site of that account; the sign-in page for a caller who is not signed
 * in. The account is the viewer's, so a site of another of the caller's accounts is a 404 too.
 */
export default async function TimelinePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!checksPublicEnabled()) return notFound();
  const r = await loadViewer();
  if (r.kind === 'signed_out') redirect(loginPath(TIMELINE_PATH));
  if (!monitoringUiOn(r.kind === 'viewer' ? r.viewer.userId : r.userId)) return notFound();
  if (r.kind !== 'viewer') return <AccountStateScreen state={r.kind} />;
  const { viewer } = r;
  const { site, change } = await searchParams;
  // A repeated parameter names no one site.
  if (Array.isArray(site)) return notFound();
  const read = await readTimeline(await supabaseServer(), viewer, site, new Date());
  if (read.kind === 'not_found') return notFound();
  const data =
    read.kind === 'no_site'
      ? noSiteTimeline(viewer)
      : timelineScreenView(viewer, read, typeof change === 'string' ? change : undefined);
  return (
    <LiveActions>
      <OpenAtHash />
      <TimelineScreen
        data={data}
        checkNow={
          data.site ? (
            <ManualLookButton key={data.site.id} siteId={data.site.id} looks={data.manualLooks} />
          ) : null
        }
      />
    </LiveActions>
  );
}
