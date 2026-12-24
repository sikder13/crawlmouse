import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { loginPath } from '@/lib/auth/login-path';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { supabaseServer } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Sites',
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

/**
 * /sites has no list of its own: the dashboard is the list. A signed-in reader is sent there and
 * anyone else to sign in, then there. A 404 while V2_CHECKS_PUBLIC is off, as /sites/[id] is.
 */
export default async function SitesPage() {
  if (!checksPublicEnabled()) return notFound();
  const session = await supabaseServer();
  const {
    data: { user },
  } = await session.auth.getUser();
  redirect(user ? '/dashboard' : loginPath('/dashboard'));
}
