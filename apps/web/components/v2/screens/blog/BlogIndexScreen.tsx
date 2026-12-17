import type { ReactNode } from 'react';
import type { BlogPostMeta } from '@/lib/blog/posts';
import { BlogFrame, Breadcrumb, type BlogKind } from './BlogFrame';
import { PostList } from './PostList';
import styles from './Blog.module.css';

export interface BlogIndexProps {
  kind: Extract<BlogKind, 'index' | 'research'>;
  title: ReactNode;
  lead: ReactNode;
  posts: readonly BlogPostMeta[];
  /** A topic every post here has, left off each row (the research page's own tag). */
  hideTag?: string;
  /** Home / Blog above the title (the research page). */
  breadcrumb?: boolean;
  ld?: ReactNode;
}

/**
 * /blog and /blog/research: the title and its line as the page's hero, then the posts as cards, the
 * newest (on research, the study) leading across the grid.
 */
export function BlogIndexScreen({
  kind,
  title,
  lead,
  posts,
  hideTag,
  breadcrumb = false,
  ld,
}: BlogIndexProps) {
  return (
    <BlogFrame kind={kind} ld={ld}>
      <main className={`${styles.main} ${styles.wide}`}>
        {breadcrumb ? <Breadcrumb /> : null}
        <header className={`${styles.head} ${styles.hero}`}>
          <h1 className={styles.title}>{title}</h1>
          <p className={styles.lead}>{lead}</p>
        </header>
        <PostList posts={posts} hideTag={hideTag} featured />
      </main>
    </BlogFrame>
  );
}
