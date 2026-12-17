import '../../../../styles/v2/tokens.css';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { Button } from '../../Button';
import { PageShell } from '../../PageShell';
import { LOG_IN, MARKETING_NAV } from '../../footer-links';
import styles from './Blog.module.css';

/** Which page of the set a frame holds. */
export type BlogKind = 'index' | 'research' | 'author' | 'guides' | 'post';

/**
 * A blog, research, author, guides or post page in v2's marketing shell: the same nav and Log in
 * button as the v2 home, and v2's footer. `ld` is the page's structured data, drawn before its
 * content as v1 drew it.
 */
export function BlogFrame({
  kind,
  ld,
  children,
}: {
  kind: BlogKind;
  ld?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={styles.frame} data-v2-kept="" data-v2-blog={kind}>
      <PageShell
        nav={MARKETING_NAV}
        actions={
          <Button variant="quiet" href={LOG_IN.href}>
            {LOG_IN.label}
          </Button>
        }
      >
        <div className={styles.content} data-v2-blog-content="">
          {ld}
          {children}
        </div>
      </PageShell>
    </div>
  );
}

/** Home / Blog, as v1's research index and posts draw it. */
export function Breadcrumb() {
  return (
    <nav className={styles.crumbs} aria-label="Breadcrumb">
      <Link href="/">Home</Link>
      <span className={styles.sep}>/</span>
      <Link href="/blog">Blog</Link>
    </nav>
  );
}
