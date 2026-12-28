import Link from 'next/link';
import type { Route } from 'next';
import type { ReactNode } from 'react';
import type { Cluster } from '@/lib/blog/clusters';
import type { BlogPostMeta } from '@/lib/blog/posts';
import { Button } from '../../Button';
import { BlogFrame } from './BlogFrame';
import styles from './Blog.module.css';

export interface GuideTopic {
  cluster: Cluster;
  posts: readonly BlogPostMeta[];
}

/**
 * /guides, the pillar hub: each topic a section, at the id `/guides#<id>` links land on, its
 * guides as cards on a grid (two columns, one on a phone); then the closing prompt, whose button is the page's one orange element.
 * The words are v1's (`app/guides/page.tsx`).
 */
export function GuidesScreen({ topics, ld }: { topics: readonly GuideTopic[]; ld?: ReactNode }) {
  return (
    <BlogFrame kind="guides" ld={ld}>
      <main className={`${styles.main} ${styles.wide}`}>
        <header className={`${styles.head} ${styles.hero}`}>
          <h1 className={styles.title}>Guides</h1>
          <p className={styles.lead}>
            Everything we’ve written about internal linking, orphan pages, crawl depth, and getting
            your pages found — grouped by what you’re trying to do. Plain, honest, and free. When
            you’re ready,{' '}
            <Link href="/" className={styles.text}>
              grade your own site
            </Link>
            .
          </p>
        </header>

        {topics.map(({ cluster, posts }) => (
          <section key={cluster.id} id={cluster.id} className={styles.topic}>
            <div className={styles.topicHead}>
              <h2 className={styles.topicTitle}>{cluster.title}</h2>
              <p className={styles.blurb}>{cluster.blurb}</p>
            </div>
            <ul className={styles.rows}>
              {posts.map((post) => (
                <li key={post.slug} className={`${styles.row} ${styles.linkCard}`}>
                  <Link
                    href={`/blog/${post.slug}` as Route}
                    className={`${styles.guideLink} ${styles.cover}`}
                  >
                    <span className={styles.guideTitle}>{post.title}</span>
                    <span className={styles.guideText}>{post.description}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}

        <div className={`${styles.card} ${styles.prompt}`} data-v2-prompt="">
          <p className={styles.promptTitle}>See where your own site stands</p>
          <p className={styles.promptText}>
            A free grade in under two minutes — no account, no install.
          </p>
          <div className={styles.promptAction}>
            <Button variant="primary" href="/">
              Grade my site
            </Button>
          </div>
        </div>
      </main>
    </BlogFrame>
  );
}
