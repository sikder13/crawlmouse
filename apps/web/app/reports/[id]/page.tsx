import '../../../styles/v2/tokens.css';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { loginPath } from '@/lib/auth/login-path';
import { ProofScreen } from '@/components/v2/screens/proof/ProofScreen';
import { REPORT_BACK } from '@/lib/v2/copy/proof';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { SeatTheme } from '@/components/v2/SeatTheme';
import { sessionTheme } from '@/lib/v2/account/session-theme';
import { openReport } from '@/lib/v2/reports/report-page';
import { pageCapture } from '@/lib/v2/reports/share-proof';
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
 */
export default async function ReportProofPage({ params }: { params: Promise<{ id: string }> }) {
  if (!checksPublicEnabled()) return notFound();
  const { id } = await params;
  // Read once for the layout and this page.
  const { session, user, proof } = await openReport(id);
  if (!user) redirect(loginPath(`/reports/${encodeURIComponent(id)}`));
  if (proof === null) return notFound();
  // With the user already read; it never fails the page.
  const theme = await sessionTheme({ session, user });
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
