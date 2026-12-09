import type { ReactNode } from 'react';
import { KeptShell } from './KeptShell';
import { withoutV1Chrome, type V1Layout } from './v1-chrome';
import styles from './BlogShell.module.css';

/**
 * Which of the set's templates a page takes (D2's v2-blog.html, hand-off footer-pages.md §2): an
 * index of post cards (/blog, /blog/research, an author), /guides, or a post.
 */
export type BlogKind = 'index' | 'guides' | 'post';

/**
 * A blog, research, author or guides page on the v2 design. The page is v1's own output in
 * KeptShell with the v2 tone, as before: `BlogShell.module.css` draws that markup to the design
 * from a frame around it, so a layout change cannot alter a word. `kept-pages.test.tsx` holds the
 * content equal to v1's.
 */
export function blogPage(page: ReactNode, kind: BlogKind, layouts?: readonly V1Layout[]) {
  return (
    <div className={`${styles.frame} ${styles[kind]}`} data-v2-blog={kind}>
      <KeptShell tone="v2">{withoutV1Chrome(page, layouts)}</KeptShell>
    </div>
  );
}
