import Link from 'next/link';
import type { Route } from 'next';
import type { ReactNode } from 'react';
import type { BlogPostMeta } from '@/lib/blog/posts';
import { formatPostDate } from '@/lib/blog/format';
import { authorPath, getAuthor } from '@/lib/blog/authors';
import { addedQuestions, addedSummary } from '@/lib/blog/answers';
import { checksExplainedBy, clusterHub, clusterOf, relatedPosts } from '@/lib/blog/clusters';
import { CHECK_COPY, checkPath } from '@/lib/v2/copy/check-pages';
import { JsonLd, faqLd } from '@/lib/seo/jsonld';
import { Button } from '../../Button';
import { BlogFrame, Breadcrumb } from './BlogFrame';
import { proseOf } from './prose';
import styles from './Blog.module.css';

export interface BlogPostProps {
  meta: BlogPostMeta;
  /** The post's body as it renders (`lib/blog/registry.tsx`), drawn by `proseOf`. */
  body: ReactNode;
  /** "Keep reading": the posts v1's page picks. */
  related: readonly BlogPostMeta[];
  /** Whether the /check pages answer (V2_CHECKS_PUBLIC), so they are linked. */
  checksPublic: boolean;
  ld?: ReactNode;
}

/** The byline: the author, the dates and the reading time, in v1's words and order. */
function Byline({ meta }: { meta: BlogPostMeta }) {
  const author = meta.author ? getAuthor(meta.author) : null;
  return (
    <div className={styles.byline}>
      {author && (
        <span className={styles.author}>
          <span>
            By{' '}
            <Link href={authorPath(author.slug) as Route} rel="author">
              {author.name}
            </Link>
            <span>
              , {author.role} (<a href={author.linkedin}>LinkedIn</a>)
            </span>
          </span>
          <span className={styles.dot}>·</span>
        </span>
      )}
      <time dateTime={meta.publishedAt}>{formatPostDate(meta.publishedAt)}</time>
      {meta.updatedAt && meta.updatedAt !== meta.publishedAt && (
        <>
          <span className={styles.dot}>·</span>
          <time dateTime={meta.updatedAt}>Last updated {formatPostDate(meta.updatedAt)}</time>
        </>
      )}
      <span className={styles.dot}>·</span>
      <span>{meta.readingMinutes} min read</span>
    </div>
  );
}

/** A post's place in its topic cluster: related posts, the /check pages it explains, its hub. */
function ClusterNav({ slug, checksPublic }: { slug: string; checksPublic: boolean }) {
  const cluster = clusterOf(slug);
  if (!cluster) return null;
  const checks = checksPublic ? checksExplainedBy(slug) : [];
  return (
    <nav aria-label="More on this topic" className={styles.after}>
      <h2 className={styles.afterTitle}>Related guides</h2>
      <ul className={styles.afterList}>
        {relatedPosts(slug).map((p) => (
          <li key={p.slug}>
            <Link href={`/blog/${p.slug}` as Route} className={styles.text}>
              {p.title}
            </Link>
          </li>
        ))}
        {checks.map((q) => (
          <li key={q}>
            <Link href={checkPath(q) as Route} className={styles.text}>
              {CHECK_COPY[q].h1}
            </Link>{' '}
            <span className={styles.aside}>A free check</span>
          </li>
        ))}
      </ul>
      <p className={styles.hub}>
        <Link href={clusterHub(cluster) as Route} className={styles.text}>
          All guides in “{cluster.title}”
        </Link>
      </p>
    </nav>
  );
}

/**
 * `/blog/<slug>`: the long-form article (title, byline, the answer layer's summary, the body, the
 * questions it answers), then the prompt to grade a site, whose button is the page's one orange
 * element, Keep reading and Related guides. Every word, link and heading is v1's
 * (`components/blog/ArticleLayout.tsx`).
 */
export function BlogPostScreen({ meta, body, related, checksPublic, ld }: BlogPostProps) {
  const summary = addedSummary(meta.slug);
  const questions = addedQuestions(meta.slug);
  return (
    <BlogFrame kind="post" ld={ld}>
      <main className={`${styles.main} ${styles.reading}`}>
        <Breadcrumb />
        <article>
          <header>
            <h1 className={styles.title}>{meta.title}</h1>
            <Byline meta={meta} />
            {summary && <p className={styles.summary}>{summary}</p>}
          </header>
          <div className={styles.prose} data-v2-prose="">
            {proseOf(body)}
          </div>
          {questions.length > 0 && (
            <section className={styles.questions} aria-labelledby="questions-this-answers">
              <h2 id="questions-this-answers">Questions this answers</h2>
              {questions.map((q) => (
                <div key={q.question}>
                  <h3>{q.question}</h3>
                  <p>{q.text}</p>
                </div>
              ))}
              <JsonLd
                data={faqLd(questions.map((q) => ({ question: q.question, answer: q.text })))}
              />
            </section>
          )}
        </article>

        <aside className={`${styles.card} ${styles.prompt}`} data-v2-prompt="">
          <h2 className={styles.promptTitle}>See how your own internal linking grades</h2>
          <p className={styles.promptText}>
            Crawlmouse crawls your site, maps every internal link, and grades what it finds. Free,
            no install.
          </p>
          <div className={styles.promptAction}>
            <Button variant="primary" href="/">
              Audit your site free
            </Button>
          </div>
        </aside>

        {related.length > 0 && (
          <section className={styles.after}>
            <h2 className={styles.afterTitle}>Keep reading</h2>
            <ul className={styles.afterCards}>
              {related.map((p) => (
                <li key={p.slug} className={styles.linkCard}>
                  <Link
                    href={`/blog/${p.slug}` as Route}
                    className={`${styles.cover} ${styles.afterLink}`}
                  >
                    {p.title}
                  </Link>
                  <p className={styles.afterText}>{p.excerpt}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
        <ClusterNav slug={meta.slug} checksPublic={checksPublic} />
      </main>
    </BlogFrame>
  );
}
