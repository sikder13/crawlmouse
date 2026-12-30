import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { openClient } from '@/lib/v2/agency/client-page';

/**
 * The refusal of a client's page and of its before-and-after page, made before anything is streamed
 * (issue #733), as a site's page is refused (`app/sites/[id]/layout.tsx`). `loading.tsx` in this
 * folder wraps the pages, not this layout, and the list's own is in `(list)/`, so a `notFound()` here
 * answers 404. Each page makes the same checks again, from the same read.
 *
 * A signed-out caller is left to the page, which sends them to sign in and back to its own address: a
 * layout is not told which of the two pages was asked for. An account below Agency is let through to
 * the page's gate.
 */
export default async function ClientLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ siteId: string }>;
}) {
  if (!checksPublicEnabled()) return notFound();
  const { user, site } = await openClient((await params).siteId);
  if (user && site === null) return notFound();
  return children;
}
