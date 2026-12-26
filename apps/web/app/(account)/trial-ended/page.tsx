import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { TrialEndedScreen, TrialEndScreen } from '@/components/v2/screens/trial-end/TrialEndScreen';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { packetedFixIds } from '@/lib/v2/account/fix-rows';
import { mintedLinks } from '@/lib/v2/account/public-links';
import { readSettingsPage } from '@/lib/v2/account/settings-pages';
import { supabaseCheckReader } from '@/lib/v2/pipeline/load';
import { checkoutOpen } from '@/lib/v2/view/account-shell';
import { trialPage } from '@/lib/v2/view/trial-end';
import { loginPath } from '@/lib/auth/login-path';

// Not indexed, not in the sitemap and rendered per request: the (account) layout says so for
// every page in the group.
export const metadata: Metadata = { title: 'Your trial' };

/**
 * Trial ending (spec 27 `trialEnded`), one page for both states, for any member: before the end,
 * read now, and after it, back on Free. An account with no trial to show, or no primary site to show
 * it of, is sent to Settings › Plan; a 404 while V2_CHECKS_PUBLIC is off.
 */
export default async function TrialEndedPage() {
  if (!checksPublicEnabled()) return notFound();
  const page = await readSettingsPage();
  if (page.kind === 'signed_out') redirect(loginPath('/trial-ended'));
  if (page.kind === 'none') notFound();
  // The links a v2 mint wrote, for this reader's sites: the page says those keep working.
  // One optional row on this page, so a failed read leaves it out rather than failing the page.
  const siteIds = page.d.sites.map((s) => s.id);
  const [links, packeted] = await Promise.all([
    mintedLinks(supabaseAdmin(), page.viewer.accountId, siteIds).catch(() => []),
    // The page counts the fixes with a packet; the records it was given hold none (issue #567).
    packetedFixIds(supabaseCheckReader(supabaseAdmin()), siteIds),
  ]);
  const shown = trialPage({ ...page.d, reports: [...page.d.reports, ...links] }, page.viewer, {
    billingEnd: page.billingEnd,
    role: page.role,
    packeted,
    // While paying is kept to one user, that user still sees the checkout (V2_BILLING_ONLY_USER).
    billingOpen: checkoutOpen(process.env, page.userId),
  });
  if (shown === null) redirect(page.role === 'owner' ? '/settings/plan' : '/dashboard');
  return (
    <LiveActions>
      {shown.kind === 'before' ? (
        <TrialEndScreen data={shown.view} />
      ) : (
        <TrialEndedScreen data={shown.view} />
      )}
    </LiveActions>
  );
}
