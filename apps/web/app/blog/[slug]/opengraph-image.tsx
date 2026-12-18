import { ImageResponse } from 'next/og';
import { POSTS_BY_SLUG, allPostSlugs } from '@/lib/blog/posts';
import { BlogShareCard, shareFonts } from '@/lib/v2/social-card';

// Per-post social card so each article shares its own image (its title), not the generic homepage
// card. Drawn on the v2 tokens (issue #426).
export const alt = 'A Crawlmouse guide to internal linking and site structure';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export function generateStaticParams() {
  return allPostSlugs().map((slug) => ({ slug }));
}

export default async function BlogOgImage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const title = POSTS_BY_SLUG.get(slug)?.title ?? 'The Crawlmouse blog';

  return new ImageResponse(<BlogShareCard title={title} />, { ...size, fonts: shareFonts() });
}
