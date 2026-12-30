import '../../styles/v2/tokens.css';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AccountStateScreen } from '@/components/v2/screens/account/AccountStateScreen';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { CompetitorsScreen } from '@/components/v2/screens/competitors/CompetitorsScreen';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { featureShown } from '@/lib/feature-switch';
import { supabaseServer } from '@/lib/supabase/server';
import { readAccount } from '@/lib/v2/account/pages';
import { loadViewer } from '@/lib/v2/account/viewer';
import { withSwitcher } from '@/lib/v2/view/account-shell';
import { competitorsView } from '@/lib/v2/view/competitors';
import { loginPath } from '@/lib/auth/login-path';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Competitors',
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

/**
 * The rail's "Competitors" (issue #500): the reader's sites, the competitors named for each and the
 * comparisons stored on their checks. It reads those records and starts no crawl.
 *
 * A 404 while V2_CHECKS_PUBLIC is off; the dashboard while the RISK switch hides `competitors`, or
 * when the reader has no site; the sign-in page for a caller who is not signed in.
 */
export default async function CompetitorsPage() {
  if (!checksPublicEnabled()) return notFound();
  if (!featureShown('competitors')) redirect('/dashboard');
  const r = await loadViewer();
  if (r.kind === 'signed_out') redirect(loginPath('/competitors'));
  if (r.kind !== 'viewer') return <AccountStateScreen state={r.kind} />;
  const { account, seat, accounts, userId } = r.viewer;
  const { d, viewer } = await readAccount(await supabaseServer(), account.id, seat.id, new Date(), {
    userId,
  });
  const data = competitorsView(d, viewer);
  if (data.sites.length === 0) redirect('/dashboard');
  return (
    <LiveActions>
      <CompetitorsScreen data={withSwitcher(data, accounts, account.id)} />
    </LiveActions>
  );
}
