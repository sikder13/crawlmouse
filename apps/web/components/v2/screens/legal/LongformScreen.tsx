import '../../../../styles/v2/tokens.css';
import { Fragment, type ReactNode } from 'react';
import { Button } from '../../Button';
import { PageShell } from '../../PageShell';
import { LOG_IN, MARKETING_NAV } from '../../footer-links';
import { ContentsRail } from '../../longform/ContentsRail';
import { tocOf, type TocEntry } from '../../longform/toc';
import lf from '../../longform/longform.module.css';
import styles from './LongformScreen.module.css';

/** A page with this many sections or more gets the contents rail (D2, footer-pages.md §1). */
export const RAIL_FROM = 3;

/** One section of a long-form page: its heading, listed in the contents, and what follows it. */
export interface LongformSection {
  heading: string;
  body: ReactNode;
  /** Drawn in a box of its own (/bot's sections). */
  boxed?: boolean;
}

/**
 * The marketing shell around a long-form page (D2's long-form template): the v2 header with its
 * Log in link, the page, the v2 footer. Its print rules hide the header, the footer and the
 * contents, and print dark text on paper.
 */
export function LongformFrame({ children }: { children: ReactNode }) {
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
        <div className={styles.legal} data-v2-legal="" data-v2-native="">
          {children}
        </div>
      </PageShell>
    </div>
  );
}

/** "On this page" under the title, below 1040px: shut on arrival, its rows 44px tall. */
function ContentsDisclosure({ entries }: { entries: readonly TocEntry[] }) {
  return (
    <details className={lf.tocm} data-v2-contents="disclosure">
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

export interface LongformScreenProps {
  title: string;
  /** "Last updated: …" under the title. */
  updated?: ReactNode;
  /** The paragraph under the title on a page without a date line (/bot). */
  lead?: ReactNode;
  /** What comes before the first section heading. */
  intro?: ReactNode;
  sections?: readonly LongformSection[];
}

/**
 * A legal or about page on the long-form template: the title, the date line or the lead, the
 * contents (a rail at 1040px and wider, a disclosure under the title below it) from three sections,
 * and the body. Each section heading carries the id its contents link names, made from its words.
 */
export function LongformScreen({
  title,
  updated,
  lead,
  intro,
  sections = [],
}: LongformScreenProps) {
  const toc = tocOf(sections.map((s) => s.heading));
  const rail = toc.length >= RAIL_FROM;
  return (
    <LongformFrame>
      <div className={rail ? lf.lf : `${lf.lf} ${lf.norail}`} data-v2-longform="">
        <div className={lf.grid}>
          {rail ? <ContentsRail entries={toc} /> : null}
          <main className={lf.article}>
            <header className={lf.head}>
              <h1>{title}</h1>
              {updated !== undefined ? (
                <p className={lf.updated} data-v2-updated="">
                  {updated}
                </p>
              ) : null}
              {lead !== undefined ? <p className={lf.lead}>{lead}</p> : null}
            </header>
            {rail ? <ContentsDisclosure entries={toc} /> : null}
            <div className={lf.body}>
              {intro}
              {sections.map((s, i) => {
                const id = toc[i]!.id;
                const heading = <h2 id={id}>{s.heading}</h2>;
                return s.boxed ? (
                  <div key={id} className={lf.box} data-v2-box="">
                    {heading}
                    {s.body}
                  </div>
                ) : (
                  <Fragment key={id}>
                    {heading}
                    {s.body}
                  </Fragment>
                );
              })}
            </div>
          </main>
        </div>
      </div>
    </LongformFrame>
  );
}
