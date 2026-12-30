import '../../styles/v2/tokens.css';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AccountStateScreen } from '@/components/v2/screens/account/AccountStateScreen';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { ChangesLogScreen } from '@/components/v2/screens/changes-log/ChangesLogScreen';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { supabaseServer } from '@/lib/supabase/server';
import { readAccount } from '@/lib/v2/account/pages';
import { loadViewer } from '@/lib/v2/account/viewer';
import { monitoringUiOn } from '@/lib/v2/sprint-switch';
import { withSwitcher } from '@/lib/v2/view/account-shell';
import { changesLogView } from '@/lib/v2/view/changes-log';
import { TIMELINE_PATH } from '@/lib/v2/view/timeline-screen';
import { loginPath } from '@/lib/auth/login-path';

export const dynamic = 'force-dynamic';

// A signed-in page: never a search result.
export const metadata: Metadata = {
  title: 'Changes',
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

/** One value of a query parameter: a repeated one is read as not set. */
const one = (v: string | string[] | undefined): string | undefined =>
  typeof v === 'string' ? v : undefined;

/**
 * The Changes log (CC-28 D8, spec 27 `changeLog`): every change of the account the caller acts in,
 * newest first, filtered by `?site=&kind=&since=`, for any signed-in member. A 404 while
 * V2_CHECKS_PUBLIC is off; the sign-in page for a caller who is not signed in; the Timeline, of the
 * same site, where V2_MONITORING_UI is on for the caller (issue #696).
 */
export default async function ChangesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!checksPublicEnabled()) return notFound();
  const r = await loadViewer();
  if (r.kind === 'signed_out') redirect(loginPath('/changes'));
  if (r.kind !== 'viewer') return <AccountStateScreen state={r.kind} />;
  const { account, seat, accounts, userId } = r.viewer;
  const q = await searchParams;
  // Where the reader has the Timeline, the rail's entry and old links to this page lead there.
  if (monitoringUiOn(userId)) {
    const site = one(q.site);
    redirect(site ? `${TIMELINE_PATH}?site=${encodeURIComponent(site)}` : TIMELINE_PATH);
  }
  // The log links each change to its fix, so every fix a change names is read.
  const { d, viewer } = await readAccount(await supabaseServer(), account.id, seat.id, new Date(), {
    everyChange: true,
    userId,
  });
  return (
    <LiveActions>
      <ChangesLogScreen
        data={withSwitcher(
          changesLogView(
            d,
            viewer,
            { site: one(q.site), kind: one(q.kind), since: one(q.since) },
            '/changes',
          ),
          accounts,
          account.id,
        )}
      />
    </LiveActions>
  );
}
