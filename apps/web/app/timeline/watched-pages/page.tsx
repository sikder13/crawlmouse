import '../../../styles/v2/tokens.css';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AccountStateScreen } from '@/components/v2/screens/account/AccountStateScreen';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { WatchedPages } from '@/components/v2/screens/site/WatchedPages';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { loginPath } from '@/lib/auth/login-path';
import { supabaseServer } from '@/lib/supabase/server';
import { isId } from '@/lib/v2/account/route';
import { readSites } from '@/lib/v2/account/timeline-read';
import { loadViewer } from '@/lib/v2/account/viewer';
import { neverAnswered, readWatchedPages, WATCHED_PAGES_MAX } from '@/lib/v2/account/watched-pages';
import { monitoringUiOn } from '@/lib/v2/sprint-switch';
import { TIMELINE_PATH } from '@/lib/v2/view/timeline-screen';
import { WATCHED_PAGES_PATH, watchedPagesView } from '@/lib/v2/view/watched-pages';

export const dynamic = 'force-dynamic';

// A signed-in page: never a search result.
export const metadata: Metadata = {
  title: 'Watched pages',
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

/**
 * One site's watched pages (issue #696), a section of the Timeline and under its rules: `?site=`, or
 * the first site of the account the caller acts in; a 404 while V2_CHECKS_PUBLIC is off, where
 * V2_MONITORING_UI is off for the caller, and for an address that names no live site of that account.
 * An account with no site is sent to the Timeline, which says so. A failed read throws to the
 * Timeline's error page.
 */
export default async function WatchedPagesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!checksPublicEnabled()) return notFound();
  const r = await loadViewer();
  if (r.kind === 'signed_out') redirect(loginPath(WATCHED_PAGES_PATH));
  if (!monitoringUiOn(r.kind === 'viewer' ? r.viewer.userId : r.userId)) return notFound();
  if (r.kind !== 'viewer') return <AccountStateScreen state={r.kind} />;
  const { viewer } = r;
  const { site: asked } = await searchParams;
  // A repeated parameter names no one site.
  if (Array.isArray(asked)) return notFound();
  const id = asked?.toLowerCase();
  if (id !== undefined && !isId(id)) return notFound();

  const session = await supabaseServer();
  const sites = await readSites(session, viewer.account.id);
  const site =
    id === undefined ? (sites.find((s) => !s.staging) ?? sites[0]) : sites.find((s) => s.id === id);
  if (!site) {
    if (id === undefined) redirect(TIMELINE_PATH);
    return notFound();
  }
  const pages = await readWatchedPages(session, site.id);
  const never = await neverAnswered(session, site.id, pages);
  return (
    <LiveActions>
      <WatchedPages
        key={site.id}
        data={watchedPagesView(viewer, { sites, site, pages, never }, WATCHED_PAGES_MAX)}
      />
    </LiveActions>
  );
}
