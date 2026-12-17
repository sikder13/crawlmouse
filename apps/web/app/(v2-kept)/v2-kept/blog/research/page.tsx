import { notFound } from 'next/navigation';
import { researchPage } from '@/app/(v2-kept)/_lib/BlogPages';
import { checksPublicEnabled } from '@/lib/auth/flags';

export { metadata } from '@/app/blog/research/page';

/** `/blog/research` on v2 (`BlogPages`) while V2_CHECKS_PUBLIC is on (CC-36 D3, `V2_REWRITES`); a 404 with it off. */
export default function KeptResearchIndex() {
  if (!checksPublicEnabled()) return notFound();
  return researchPage();
}
