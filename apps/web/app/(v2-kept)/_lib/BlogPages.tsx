import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { AuthorScreen } from '@/components/v2/screens/blog/AuthorScreen';
import { BlogIndexScreen } from '@/components/v2/screens/blog/BlogIndexScreen';
import { BlogPostScreen } from '@/components/v2/screens/blog/BlogPostScreen';
import { GuidesScreen, type GuideTopic } from '@/components/v2/screens/blog/GuidesScreen';
import { postLd } from '@/components/v2/screens/blog/post-ld';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { authorPath, getAuthor, personLd } from '@/lib/blog/authors';
import { CLUSTERS } from '@/lib/blog/clusters';
import {
  POSTS_BY_SLUG,
  postsByAuthor,
  postsNewestFirst,
  postsWithTag,
  type BlogPostMeta,
} from '@/lib/blog/posts';
import { getPost } from '@/lib/blog/registry';
import { TAGS } from '@/lib/blog/tags';
import { JsonLd, breadcrumbLd } from '@/lib/seo/jsonld';

/*
 * The blog, research, guides, author and post pages on v2 (issue #424), each built from the data
 * v1's page reads, with v1's words and v1's structured data. The kept targets
 * (`v2-kept/{blog,blog/research,guides,authors/[slug],blog/[slug]}`) draw these behind their flag
 * check, and the kept previews draw the same, so a preview is its page as served.
 */

/** `/blog` (v1: `app/blog/page.tsx`). */
export function blogIndexPage(): ReactNode {
  return (
    <BlogIndexScreen
      kind="index"
      title="The Crawlmouse blog"
      lead="Practical guides to internal linking, site structure, and the technical SEO that decides whether your pages get found."
      posts={postsNewestFirst()}
    />
  );
}

const RESEARCH = TAGS.research;

/** `/blog/research` (v1: `app/blog/research/page.tsx`). */
export function researchPage(): ReactNode {
  return (
    <BlogIndexScreen
      kind="research"
      breadcrumb
      title={RESEARCH.label}
      lead="Live tests of how real websites answer AI crawlers, with the source files behind the numbers and what the tests did not measure."
      posts={postsWithTag(RESEARCH.slug)}
      hideTag={RESEARCH.slug}
      ld={
        <JsonLd
          data={breadcrumbLd([
            { name: 'Home', path: '/' },
            { name: 'Blog', path: '/blog' },
            { name: RESEARCH.label, path: RESEARCH.path },
          ])}
        />
      }
    />
  );
}

/** Each topic with its posts, in v1's order; a topic with none is left out, as v1 leaves it. */
function guideTopics(): GuideTopic[] {
  return CLUSTERS.map((cluster) => ({
    cluster,
    posts: cluster.slugs
      .map((slug) => POSTS_BY_SLUG.get(slug))
      .filter((p): p is NonNullable<typeof p> => Boolean(p)),
  })).filter((t) => t.posts.length > 0);
}

/** `/guides` (v1: `app/guides/page.tsx`). */
export function guidesPage(): ReactNode {
  return (
    <GuidesScreen
      topics={guideTopics()}
      ld={
        <JsonLd
          data={breadcrumbLd([
            { name: 'Home', path: '/' },
            { name: 'Guides', path: '/guides' },
          ])}
        />
      }
    />
  );
}

/**
 * `/authors/<slug>` (v1: `app/authors/[slug]/page.tsx`). As on v1, an author with no post has no
 * page: a 404.
 */
export function authorPage(slug: string): ReactNode {
  const author = getAuthor(slug);
  const posts = author ? postsByAuthor(author.slug) : [];
  if (!author || posts.length === 0) notFound();
  return (
    <AuthorScreen
      author={author}
      posts={posts}
      ld={
        <>
          <JsonLd data={{ '@context': 'https://schema.org', ...personLd(author) }} />
          <JsonLd
            data={breadcrumbLd([
              { name: 'Home', path: '/' },
              { name: 'Blog', path: '/blog' },
              { name: author.name, path: authorPath(author.slug) },
            ])}
          />
        </>
      }
    />
  );
}

/**
 * "Keep reading", as v1's page picks it: the two newest posts, never a research-tagged one. One
 * line on purpose: __tests__/crawled-text-cut-guard.test.ts inventories this exact line.
 */
function keepReading(slug: string): BlogPostMeta[] {
  // prettier-ignore
  return postsNewestFirst().filter((p) => p.slug !== slug && !(p.tags ?? []).includes('research')).slice(0, 2);
}

/**
 * `/blog/<slug>` (v1: `app/blog/[slug]/page.tsx` in `components/blog/ArticleLayout.tsx`). A slug
 * that names no post is a 404. The body is the post's own module, drawn by `proseOf`.
 */
export function postPage(slug: string): ReactNode {
  const post = getPost(slug);
  if (!post) notFound();
  const { meta, Body } = post;
  // A body module is a plain function of no props that returns its JSX (`lib/blog/content`).
  const body = (Body as () => ReactNode)();
  return (
    <BlogPostScreen
      meta={meta}
      body={body}
      related={keepReading(meta.slug)}
      checksPublic={checksPublicEnabled()}
      ld={<JsonLd data={postLd(meta)} />}
    />
  );
}
