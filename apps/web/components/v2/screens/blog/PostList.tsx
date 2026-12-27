import Link from 'next/link';
import type { Route } from 'next';
import type { BlogPostMeta } from '@/lib/blog/posts';
import { formatPostDate } from '@/lib/blog/format';
import { getTag, type Tag } from '@/lib/blog/tags';
import styles from './Blog.module.css';

/**
 * One post in a list (/blog, /blog/research, an author), as a card: its title,
 * date and reading time, its excerpt and the words of v1's card link, then its topics as links
 * outside that link, since an `<a>` inside an `<a>` is invalid HTML. The link covers the card; the
 * topics sit above that cover. The words are v1's (`lib/blog/post-card.tsx`), less the
 * decorative arrow after "Read more". `featured` marks the card as the list's featured post.
 */
export function PostRow({
  post,
  hideTag,
  featured = false,
}: {
  post: BlogPostMeta;
  hideTag?: string;
  featured?: boolean;
}) {
  const tags = (post.tags ?? [])
    .filter((t) => t !== hideTag)
    .map((t) => getTag(t))
    .filter((t): t is Tag => t !== null);
  return (
    <li
      className={`${styles.row} ${styles.linkCard}`}
      {...(featured ? { 'data-v2-featured-post': '' } : {})}
    >
      <Link href={`/blog/${post.slug}` as Route} className={`${styles.rowLink} ${styles.cover}`}>
        <h2 className={styles.rowTitle}>{post.title}</h2>
        <div className={styles.meta}>
          <time dateTime={post.publishedAt}>{formatPostDate(post.publishedAt)}</time>
          {' · '}
          {post.readingMinutes} min read
        </div>
        <p className={styles.excerpt}>{post.excerpt}</p>
        <span className={styles.more}>Read more</span>
      </Link>
      {tags.length > 0 && (
        <p className={styles.tags}>
          {tags.map((t) => (
            <Link key={t.slug} href={t.path as Route} className={styles.tag}>
              {t.label}
            </Link>
          ))}
        </p>
      )}
    </li>
  );
}

/**
 * Posts as cards on a grid (two columns, one on a phone), in the order given. `featured` draws the
 * first post across the grid, larger and one surface step on, and marks it as the featured post
 * (/blog, /blog/research and an author).
 */
export function PostList({
  posts,
  hideTag,
  featured = false,
}: {
  posts: readonly BlogPostMeta[];
  hideTag?: string;
  featured?: boolean;
}) {
  return (
    <ul
      className={featured ? `${styles.rows} ${styles.featured}` : styles.rows}
      data-v2-posts=""
      {...(featured ? { 'data-v2-featured': '' } : {})}
    >
      {posts.map((p, i) => (
        <PostRow key={p.slug} post={p} hideTag={hideTag} featured={featured && i === 0} />
      ))}
    </ul>
  );
}
