import '../../../styles/v2/tokens.css';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { loginPath } from '@/lib/auth/login-path';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { ProofReportScreen } from '@/components/v2/screens/reports-proof/ProofReportScreen';
import { ProofScreen } from '@/components/v2/screens/proof/ProofScreen';
import { REPORT_BACK } from '@/lib/v2/copy/proof';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { SeatTheme } from '@/components/v2/SeatTheme';
import { sessionTheme } from '@/lib/v2/account/session-theme';
import { siteOrigin } from '@/lib/site-url';
import { PROOF_FILE_COPY } from '@/lib/v2/copy/proof-reports';
import { noticeLine } from '@/lib/v2/copy/notices';
import { isProofId } from '@/lib/v2/reports/proof-record';
import { openProofReport, openReport } from '@/lib/v2/reports/report-page';
import { madeLinkIn, SHARE_FLASH_COOKIE, shareUrl } from '@/lib/v2/reports/share';
import { pageCapture } from '@/lib/v2/reports/share-proof';
import { proofReportsOn } from '@/lib/v2/screen-flags';
import { withSwitcher } from '@/lib/v2/view/account-shell';
import { proofFileView } from '@/lib/v2/view/proof-file';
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
 * With V2_PROOF_REPORTS_V1 on, `<site id>-<YYYY-MM>` opens the new proof report (issue #647) of that
 * site's month for a paid account: a 404 for a site that is not among those the caller's own session
 * reads in the account they act in, and for a month outside the plan's history. With the switch off
 * such an id is a 404, as any id that is not a report's. It offers the report's PDF: one is made, downloaded
 * and shared as an audit's is, from the rows already read, and its forms come back here with a notice.
 */
export default async function ReportProofPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!checksPublicEnabled()) return notFound();
  const { id } = await params;
  if (proofReportsOn() && isProofId(id)) {
    // Read once for the layout and this page.
    const { user, report } = await openProofReport(id);
    if (!user) redirect(loginPath(`/reports/${encodeURIComponent(id)}`));
    if (report === null) return notFound();
    const { page, month, record } = report;
    const shell = proofReportsShell(page.d, page.viewer, page.role);
    const made = madeLinkIn((await cookies()).get(SHARE_FLASH_COOKIE)?.value);
    const file = proofFileView(page.d, page.viewer, month, {
      role: page.role,
      madeLink: made && { reportId: made.reportId, url: shareUrl(siteOrigin(), made.token) },
    });
    const notice = noticeLine((await searchParams) ?? {}, record.zone);
    return (
      <LiveActions>
        <ProofReportScreen
          notice={notice && { text: PROOF_FILE_COPY.notices[notice.code] ?? notice.text }}
          data={withSwitcher(
            proofReportView(record, shell, file),
            page.accounts,
            page.viewer.accountId,
          )}
        />
      </LiveActions>
    );
  }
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
