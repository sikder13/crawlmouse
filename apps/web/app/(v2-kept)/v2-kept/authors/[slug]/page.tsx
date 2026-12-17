import { notFound } from 'next/navigation';
import { authorPage } from '@/app/(v2-kept)/_lib/BlogPages';
import { checksPublicEnabled } from '@/lib/auth/flags';

export { generateMetadata, generateStaticParams } from '@/app/authors/[slug]/page';

// v1's page's (a route-segment export must be a literal in the page itself).
export const dynamicParams = false;

/**
 * `/authors/<slug>` on v2 (`BlogPages`) while V2_CHECKS_PUBLIC is on (CC-36 D3, `V2_REWRITES`); a 404
 * with it off. As on v1, an author with no post answers 404.
 */
export default async function KeptAuthorPage(props: { params: Promise<{ slug: string }> }) {
  if (!checksPublicEnabled()) return notFound();
  const { slug } = await props.params;
  return authorPage(slug);
}
