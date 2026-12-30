import type { ReactNode } from 'react';
import { notFound, redirect } from 'next/navigation';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { loginPath } from '@/lib/auth/login-path';
import { sessionUser } from '@/lib/supabase/session-user';
import { siteOfCaller } from '@/lib/v2/account/pages';
import { isId } from '@/lib/v2/account/route';

/**
 * The refusal of a site's page, made before anything is streamed. `loading.tsx` in this folder wraps
 * the page, not this layout, and no folder above this one has a `loading.tsx`, so this layout runs
 * before the response's status is sent. A `notFound()` here answers 404; the same call in the page
 * alone comes after the loading skeleton has been sent with a 200. The page makes the same checks
 * for the data it reads; within one request the two share the session and the site they read.
 */
export default async function SiteLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  if (!checksPublicEnabled()) return notFound();
  const { id } = await params;
  const { session, user } = await sessionUser();
  if (!user) redirect(loginPath(`/sites/${encodeURIComponent(id)}`));
  if (!isId(id)) notFound();
  if ((await siteOfCaller(session, user.id, id)) === null) notFound();
  return children;
}
