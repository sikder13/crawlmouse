import '../../../styles/v2/tokens.css';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { loginPath } from '@/lib/auth/login-path';
import { ProofScreen } from '@/components/v2/screens/proof/ProofScreen';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { isId } from '@/lib/v2/account/route';
import { SeatTheme } from '@/components/v2/SeatTheme';
import { sessionTheme } from '@/lib/v2/account/session-theme';
import { memberProof, pageCapture } from '@/lib/v2/reports/share-proof';
import { supabaseShareFiles } from '@/lib/v2/reports/share-store';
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
  const session = await supabaseServer();
  const {
    data: { user },
  } = await session.auth.getUser();
  const { id } = await params;
  if (!user) redirect(loginPath(`/reports/${encodeURIComponent(id)}`));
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
      <ProofScreen
        data={proofView(proof.doc)}
        back={{ href: '/reports', label: 'Back to Reports' }}
      />
    </>
  );
}
