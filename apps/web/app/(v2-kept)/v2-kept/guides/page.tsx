import { notFound } from 'next/navigation';
import GuidesPage from '@/app/guides/page';
import { blogPage } from '@/app/(v2-kept)/_lib/BlogShell';
import { checksPublicEnabled } from '@/lib/auth/flags';

export { metadata } from '@/app/guides/page';

/** `/guides` on the v2 design (`BlogShell`) while V2_CHECKS_PUBLIC is on (CC-36 D3, `V2_REWRITES`); a 404 with it off. */
export default function KeptGuidesPage() {
  if (!checksPublicEnabled()) return notFound();
  return blogPage(GuidesPage(), 'guides');
}
