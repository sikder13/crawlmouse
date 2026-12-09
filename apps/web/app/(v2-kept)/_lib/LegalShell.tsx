import '../../../styles/v2/tokens.css';
import { createElement, type ReactNode } from 'react';
import { Button } from '@/components/v2/Button';
import { PageShell } from '@/components/v2/PageShell';
import { LOG_IN, MARKETING_NAV } from '@/components/v2/footer-links';
import { LegalPage } from '@/components/legal/LegalPage';
import { ContentsRail } from './ContentsRail';
import { readLongform, restyleAll, type Longform, type TocEntry } from './longform';
import { withoutV1Chrome } from './v1-chrome';
import styles from './LegalShell.module.css';
import lf from '@/components/v2/longform/longform.module.css';

/** A page with this many sections or more gets the contents rail (D2, footer-pages.md §1). */
export const RAIL_FROM = 3;

/** "On this page" under the title, below 1040px: shut on arrival, its rows 44px tall. */
function ContentsDisclosure({ entries }: { entries: readonly TocEntry[] }) {
  return (
    <details className={lf.tocm} data-add="" data-v2-contents="disclosure">
      <summary>
        On this page <span className={lf.count}>({entries.length})</span>
      </summary>
      <nav aria-label="On this page">
        <ol>
          {entries.map((e) => (
            <li key={e.id}>
              <a href={`#${e.id}`}>{e.text}</a>
            </li>
          ))}
        </ol>
      </nav>
    </details>
  );
}

function Article({ page }: { page: Longform }) {
  const rail = page.toc.length >= RAIL_FROM;
  const body = Array.isArray(page.body) ? page.body : [page.body];
  return (
    <div className={rail ? lf.lf : `${lf.lf} ${lf.norail}`} data-v2-longform="">
      <div className={lf.grid}>
        {rail ? <ContentsRail entries={page.toc} /> : null}
        <main className={lf.article}>
          <header className={lf.head}>
            <h1>{page.title}</h1>
            {page.updated !== null ? (
              <p className={lf.updated} data-v2-updated="">
                {page.updated}
              </p>
            ) : null}
            {page.lead !== null ? <p className={lf.lead}>{page.lead}</p> : null}
          </header>
          {rail ? <ContentsDisclosure entries={page.toc} /> : null}
          {createElement('div', { className: lf.body }, ...(body as ReactNode[]))}
        </main>
      </div>
    </div>
  );
}

/**
 * A legal or about page on D2's long-form template (`research/v2-longform.html`). The words are the
 * v1 page's own output, unchanged and in v1's order: legal text changes only with the owner's
 * sign-off, so this restyles it and rewrites nothing. What it adds is the contents rail, its
 * disclosure, and an id on each section heading.
 */
export function legalPage(page: ReactNode) {
  const stripped = withoutV1Chrome(page, [LegalPage]);
  const read = readLongform(stripped);
  return (
    <div className={styles.frame} data-v2-legal-frame="">
      <PageShell
        nav={MARKETING_NAV}
        actions={
          <Button variant="quiet" href={LOG_IN.href}>
            {LOG_IN.label}
          </Button>
        }
      >
        <div className={styles.legal} data-v2-legal="" data-v1-content="">
          {read ? <Article page={read} /> : restyleAll(stripped)}
        </div>
      </PageShell>
    </div>
  );
}
