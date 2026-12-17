import type { ReactNode } from 'react';
import type { Author } from '@/lib/blog/authors';
import type { BlogPostMeta } from '@/lib/blog/posts';
import { BlogFrame } from './BlogFrame';
import { PostList } from './PostList';
import styles from './Blog.module.css';

/** /authors/<slug>: one object, the author, then their posts as ruled rows. */
export function AuthorScreen({
  author,
  posts,
  ld,
}: {
  author: Author;
  posts: readonly BlogPostMeta[];
  ld?: ReactNode;
}) {
  return (
    <BlogFrame kind="author" ld={ld}>
      <main className={`${styles.main} ${styles.narrow}`}>
        <header className={`${styles.head} ${styles.card}`} data-v2-author="">
          <h1 className={styles.title}>{author.name}</h1>
          <p className={styles.role}>{author.role}</p>
          <p className={styles.profile}>
            <a href={author.linkedin} rel="me noopener" className={styles.text}>
              LinkedIn
            </a>
          </p>
        </header>
        <PostList posts={posts} />
      </main>
    </BlogFrame>
  );
}
