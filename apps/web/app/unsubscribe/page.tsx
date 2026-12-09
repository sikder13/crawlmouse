import '../../styles/v2/tokens.css';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { UnsubscribeScreen } from '@/components/v2/screens/unsubscribe/UnsubscribeScreen';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { UNSUBSCRIBE_DONE_COOKIE, unsubscribePageView } from '@/lib/v2/mail/unsubscribe';

// The link's token is in this page's URL: no index, and no Referer carries it on.
export const metadata: Metadata = {
  title: 'Unsubscribe',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};
export const dynamic = 'force-dynamic';

const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);

/**
 * Where an alert or summary email's footer link lands (CC-28 D7). Works signed out. It reads the
 * token and shows the choice; only the form's POST to /api/unsubscribe changes anything, and the POST's
 * cookie is what makes it say "Done" (lib/v2/mail/unsubscribe.ts). A 404 until V2_CHECKS_PUBLIC=1.
 */
export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!checksPublicEnabled()) return notFound();
  const q = await searchParams;
  const done = (await cookies()).get(UNSUBSCRIBE_DONE_COOKIE)?.value;
  const view = unsubscribePageView(
    { t: one(q.t), error: one(q.error) },
    done,
    process.env,
    new Date(),
  );
  return <UnsubscribeScreen view={view} />;
}
