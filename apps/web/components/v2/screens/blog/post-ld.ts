import { articleLd, breadcrumbLd, datasetLd } from '@/lib/seo/jsonld';
import { getAuthor, personLd } from '@/lib/blog/authors';
import { getDataset } from '@/lib/blog/datasets';
import type { BlogPostMeta } from '@/lib/blog/posts';

/**
 * A post's structured data, as v1's page builds it (`app/blog/[slug]/page.tsx`, whose helpers a
 * page module cannot export): the Article, with a named author as a Person in place of the
 * Organization; the breadcrumb; and a research post's Dataset, created by the post's author.
 * `kept-pages.test.tsx` holds the rendered JSON-LD equal to v1's for every post.
 */
function articleNode(meta: BlogPostMeta) {
  const author = meta.author ? getAuthor(meta.author) : null;
  return author ? { ...articleLd(meta), author: personLd(author) } : articleLd(meta);
}

export function postLd(meta: BlogPostMeta): object[] {
  const data = getDataset(meta.slug);
  return [
    articleNode(meta),
    breadcrumbLd([
      { name: 'Home', path: '/' },
      { name: 'Blog', path: '/blog' },
      { name: meta.title, path: `/blog/${meta.slug}` },
    ]),
    ...(data ? [datasetLd(meta, data, articleNode(meta).author)] : []),
  ];
}
