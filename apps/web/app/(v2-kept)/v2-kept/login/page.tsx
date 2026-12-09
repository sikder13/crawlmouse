import '../../../../styles/v2/tokens.css';
import type { Route } from 'next';
import { notFound, redirect } from 'next/navigation';
import { LoginScreen } from '@/components/v2/screens/login/LoginScreen';
import { accountDoorEnabled, checksPublicEnabled } from '@/lib/auth/flags';
import { safeNextPath } from '@/lib/safe-next-path';
import { supabaseServer } from '@/lib/supabase/server';

export { metadata } from '@/app/login/page';

/**
 * `/login` while V2_CHECKS_PUBLIC is on (CC-36 D3, `V2_REWRITES`); a 404 with it off, where v1's
 * page serves `/login`. It was v1's form in the v2 shell; it is now v2's Log in (lane e), and keeps
 * v1's title, robots and canonical (§13) through the re-export above.
 *
 * A person already signed in is sent on rather than shown the form (D-38): to the `next` target when
 * it is a same-origin path (`safeNextPath`), else to the dashboard. Anyone else gets the form, with
 * `next` passed on only when it is such a path, and `?signed_out=1` (where logging out lands) read
 * as the note that says so.
 */
export default async function KeptLoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!checksPublicEnabled()) return notFound();
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === 'string' ? params.next : null);
  const {
    data: { user },
  } = await (await supabaseServer()).auth.getUser();
  if (user) redirect((next ?? '/dashboard') as Route);
  return (
    <LoginScreen
      doorOpen={accountDoorEnabled()}
      next={next}
      signedOut={params.signed_out === '1'}
    />
  );
}
