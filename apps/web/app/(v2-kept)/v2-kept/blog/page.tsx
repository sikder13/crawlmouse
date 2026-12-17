import { notFound } from 'next/navigation';
import { blogIndexPage } from '@/app/(v2-kept)/_lib/BlogPages';
import { checksPublicEnabled } from '@/lib/auth/flags';

export { metadata } from '@/app/blog/page';

/** `/blog` on v2 (`BlogPages`) while V2_CHECKS_PUBLIC is on (CC-36 D3, `V2_REWRITES`); a 404 with it off. */
export default function KeptBlogIndex() {
  if (!checksPublicEnabled()) return notFound();
  return blogIndexPage();
}
