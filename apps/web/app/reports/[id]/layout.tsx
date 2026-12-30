import type { ReactNode } from 'react';
import { notFound, redirect } from 'next/navigation';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { loginPath } from '@/lib/auth/login-path';
import { isProofId } from '@/lib/v2/reports/proof-record';
import { openProofReport, openReport } from '@/lib/v2/reports/report-page';
import { proofReportsOn } from '@/lib/v2/screen-flags';

/**
 * The refusal of a report's page, made before anything is streamed (issue #733), as a site's page is
 * refused (`app/sites/[id]/layout.tsx`). `loading.tsx` in this folder wraps the page, not this layout,
 * and the list's own is in `(list)/`, so a `notFound()` here answers 404. The page makes the same
 * checks again, from the same read, and alone records that the report was viewed. With
 * V2_PROOF_REPORTS_V1 on, a month's proof report the caller may not open is refused here the same way.
 */
export default async function ReportLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  if (!checksPublicEnabled()) return notFound();
  const { id } = await params;
  if (proofReportsOn() && isProofId(id)) {
    const { user, report } = await openProofReport(id);
    if (!user) redirect(loginPath(`/reports/${encodeURIComponent(id)}`));
    if (report === null) return notFound();
    return children;
  }
  const { user, proof } = await openReport(id);
  if (!user) redirect(loginPath(`/reports/${encodeURIComponent(id)}`));
  if (proof === null) return notFound();
  return children;
}
