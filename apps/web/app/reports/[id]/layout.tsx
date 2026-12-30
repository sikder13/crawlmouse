import type { ReactNode } from 'react';
import { notFound, redirect } from 'next/navigation';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { loginPath } from '@/lib/auth/login-path';
import { openReport } from '@/lib/v2/reports/report-page';

/**
 * The refusal of a report's page, made before anything is streamed (issue #733), as a site's page is
 * refused (`app/sites/[id]/layout.tsx`). `loading.tsx` in this folder wraps the page, not this layout,
 * and the list's own is in `(list)/`, so a `notFound()` here answers 404. The page makes the same
 * checks again, from the same read, and alone records that the report was viewed.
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
  const { user, proof } = await openReport(id);
  if (!user) redirect(loginPath(`/reports/${encodeURIComponent(id)}`));
  if (proof === null) return notFound();
  return children;
}
