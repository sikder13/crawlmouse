import '../../../styles/v2/tokens.css';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { loginPath } from '@/lib/auth/login-path';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { ProofReportScreen } from '@/components/v2/screens/reports-proof/ProofReportScreen';
import { ProofScreen } from '@/components/v2/screens/proof/ProofScreen';
import { DECEMBER_PROOF_ID, decemberProof } from '@/lib/fixtures/v2/proof';
import { REPORT_BACK } from '@/lib/v2/copy/proof';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { isId } from '@/lib/v2/account/route';
import { SeatTheme } from '@/components/v2/SeatTheme';
import { readSettingsPage } from '@/lib/v2/account/settings-pages';
import { sessionTheme } from '@/lib/v2/account/session-theme';
import { memberProof, pageCapture } from '@/lib/v2/reports/share-proof';
import { supabaseShareFiles } from '@/lib/v2/reports/share-store';
import { proofReportsOn } from '@/lib/v2/screen-flags';
import { withSwitcher } from '@/lib/v2/view/account-shell';
import { proofReportsShell, proofReportView } from '@/lib/v2/view/proof-reports';
import { proofView } from '@/lib/v2/view/proof';

// Read per request: a build with the flag off would otherwise prerender this page as its 404.
export const dynamic = 'force-dynamic';

// A signed-in page: never a search result.
export const metadata: Metadata = {
  title: 'Report',
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

/**
 * A proof page, for a signed-in member whose seat covers its site (CC-31 D6b): the page a client is
 * shown through the report's share link, read here without one. A 404 while V2_CHECKS_PUBLIC is off,
 * the sign-in page for a caller who is not signed in, and a 404 for a report the caller's own
 * session does not read, one that is not a proof page, and one whose document is not stored.
 *
 * With V2_PROOF_REPORTS_V1 on, the fixture's one id opens the new proof report (issue #647) for a paid
 * account; with it off that id is a 404, as any id that is not a report's.
 */
export default async function ReportProofPage({ params }: { params: Promise<{ id: string }> }) {
  if (!checksPublicEnabled()) return notFound();
  const session = await supabaseServer();
  const {
    data: { user },
  } = await session.auth.getUser();
  const { id } = await params;
  if (!user) redirect(loginPath(`/reports/${encodeURIComponent(id)}`));
  if (proofReportsOn() && id === DECEMBER_PROOF_ID) {
    const page = await readSettingsPage();
    if (page.kind !== 'account' || page.tier === 'free') return notFound();
    const zone = page.d.accounts[0]?.timezone ?? 'UTC';
    const shell = proofReportsShell(page.d, page.viewer, page.role);
    return (
      <LiveActions>
        <ProofReportScreen
          data={withSwitcher(
            proofReportView(decemberProof(zone), shell),
            page.accounts,
            page.viewer.accountId,
          )}
        />
      </LiveActions>
    );
  }
  if (!isId(id)) return notFound();
  const admin = supabaseAdmin();
  // The theme is read beside the proof, with the user already read, and never fails the page.
  const [proof, theme] = await Promise.all([
    memberProof({ session, admin, files: supabaseShareFiles(admin) }, id),
    sessionTheme({ session, user }),
  ]);
  if (proof === null) return notFound();
  await (
    await pageCapture()
  )('proof_viewed', { accountId: proof.accountId, userId: user.id }, { via: 'account' });
  return (
    <>
      {theme ? <SeatTheme theme={theme} /> : null}
      <ProofScreen data={proofView(proof.doc)} back={REPORT_BACK} />
    </>
  );
}
