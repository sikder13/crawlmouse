import '../../../../../styles/v2/tokens.css';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { BeforeAfterScreen } from '@/components/v2/screens/agency/BeforeAfterScreen';
import { MatrixScreen } from '@/components/v2/screens/agency/MatrixScreen';
import { FirstCheckScreen } from '@/components/v2/screens/site/FirstCheckScreen';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { loginPath } from '@/lib/auth/login-path';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { readAccount, siteOfCaller, withComparedFixes } from '@/lib/v2/account/pages';
import { isId } from '@/lib/v2/account/route';
import { chosenFromRequest, readViewer } from '@/lib/v2/account/viewer';
import { noticeLine } from '@/lib/v2/copy/notices';
import { fixPageOf } from '@/lib/v2/fix-page';
import { agencyGate } from '@/lib/v2/view/agency-matrix';
import { clientBeforeAfterView } from '@/lib/v2/view/client-before-after';

export const dynamic = 'force-dynamic';

// A signed-in page: never a search result.
export const metadata: Metadata = {
  title: 'Client, before and after',
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

/**
 * One client of an agency, before and after (issue #541). It opens as the client's page does
 * (`../page.tsx`): the same 404s, the sign-in page for a caller who is not signed in, and the gate
 * on an account below Agency.
 */
export default async function ClientBeforeAfterPage({
  params,
  searchParams,
}: {
  params: Promise<{ siteId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!checksPublicEnabled()) return notFound();
  const { siteId } = await params;
  const session = await supabaseServer();
  const {
    data: { user },
  } = await session.auth.getUser();
  if (!user) redirect(loginPath(`/agency/clients/${encodeURIComponent(siteId)}/before-after`));
  if (!isId(siteId)) notFound();
  const now = new Date();
  const site = await siteOfCaller(session, user.id, siteId, now);
  if (site === null) notFound();
  const query = await searchParams;
  const fixPage = fixPageOf(query);
  const chosen = await chosenFromRequest();
  const [read, found] = await Promise.all([
    readAccount(session, site.accountId, site.seatId, now, { page: fixPage, userId: user.id }),
    readViewer(
      { session, admin: supabaseAdmin(), now: () => now },
      { id: user.id, email: user.email ?? null },
      chosen,
    ),
  ]);
  const { d, viewer } = read;
  const reader =
    found.kind === 'viewer'
      ? { accounts: found.viewer.accounts, actingIn: found.viewer.account.id }
      : {};

  const gate = agencyGate(d, viewer, reader);
  if (gate) {
    return (
      <LiveActions>
        <MatrixScreen data={gate} />
      </LiveActions>
    );
  }
  const compared = await withComparedFixes(read, siteId);
  const page = clientBeforeAfterView(compared.d, viewer, siteId, reader, {
    page: fixPage,
    known: compared.known,
  });
  if (page === null) notFound();
  const notice = noticeLine(query, d.accounts[0]!.timezone);
  return (
    <LiveActions>
      {page.kind === 'first_check' ? (
        <FirstCheckScreen data={page.first} notice={notice} />
      ) : (
        <BeforeAfterScreen data={page} notice={notice} />
      )}
    </LiveActions>
  );
}
