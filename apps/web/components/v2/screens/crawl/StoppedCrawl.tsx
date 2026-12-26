import { useId, type ReactNode } from 'react';
import { Button } from '../../Button';
import { Heading } from '../../Heading';
import { HeaderSlot } from '../../HeaderSlot';
import { PageShell } from '../../PageShell';
import { CLOSED_FOOTER_GATES } from '../../footer-links';
import { FREE_AUDIT_CRUMB, type CrawlCrumb } from '../../../../lib/v2/view/crawl';
import { count } from '../../../../lib/v2/view/running';
import styles from './CrawlScreen.module.css';

/**
 * A check that is not running and has no result (paused, failed, expired), as the Running 3 frame
 * draws it: every sentence is the check page's own (`stoppedOf`), each in its place.
 */
export interface StoppedView {
  state: 'deferred' | 'failed' | 'expired';
  host: string;
  eyebrow: string;
  heading: string;
  /** The line under the heading: when the rest resumes, when it stopped, or when it expired. */
  line: string;
  /** The counts the row holds; null when it holds none, and the counts are not drawn. */
  counts: { pages: number; links: number } | null;
  card: {
    title: string | null;
    /** One sentence a job, as a list; empty for none. */
    list: readonly string[];
    lines: readonly string[];
    action: { label: string; href: string } | null;
  };
  /** The closing line under the card; null for none. */
  leave: string | null;
}

/**
 * The Running 3 frame without the map (CTO 056, owner green 2026-12-09): no map is stored for a
 * check that did not finish, so none is drawn, and the card sits in the page's flow under the
 * header, where nothing can cover it at any width. `cancel` is the paused check's control, drawn
 * where the running page has it.
 */
export function StoppedCrawl({
  view,
  cancel = null,
  signedIn = false,
  crumb = FREE_AUDIT_CRUMB,
}: {
  view: StoppedView;
  cancel?: ReactNode;
  /** The server knows the reader is signed in; otherwise the header reads the session cookie. */
  signedIn?: boolean;
  /** The breadcrumb's first link for this reader (`crawlCrumb`), as on the running page. */
  crumb?: CrawlCrumb | undefined;
}) {
  const h1Id = useId();
  const cardId = useId();
  const Card = view.card.title ? 'section' : 'div';
  return (
    <PageShell
      header="app"
      footerGates={CLOSED_FOOTER_GATES}
      // Settings: the route that draws this answers 404 without the flag /settings needs (HeaderSlot).
      actions={<HeaderSlot signedIn={signedIn} settings />}
    >
      <main
        className={styles.main}
        data-v2-running=""
        data-v2-stopped={''}
        data-v2-state={view.state}
      >
        <div className={styles.crumbBar}>
          <nav aria-label="Breadcrumb" className={styles.crumb}>
            <ol>
              <li>
                <a href={crumb.href}>{crumb.label}</a>
              </li>
              <li>
                <span aria-current="page" className={styles.crumbHost}>
                  {view.host}
                </span>
              </li>
            </ol>
          </nav>
          {cancel ? <div className={styles.crumbActions}>{cancel}</div> : null}
        </div>
        <section className={styles.stopped} aria-labelledby={h1Id}>
          <header className={styles.stoppedCap}>
            <p className={styles.eye}>{view.eyebrow}</p>
            <Heading level={1} size="m" id={h1Id} className={styles.h1}>
              {view.heading}
            </Heading>
            <p className={styles.line}>{view.line}</p>
          </header>
          {view.counts ? (
            <dl className={`${styles.counts} ${styles.stoppedCounts}`}>
              <div>
                <dt>Pages read</dt>
                <dd data-v2-count="pages">{count(view.counts.pages)}</dd>
              </div>
              <div>
                <dt>Links found</dt>
                <dd data-v2-count="links">{count(view.counts.links)}</dd>
              </div>
            </dl>
          ) : null}
        </section>
        <div className={styles.pad}>
          {/* A card with no heading is not a region of its own: named after the page heading it
              would repeat the outer section's landmark (axe landmark-unique), so it is a plain block. */}
          <Card
            className={`${styles.card} ${styles.stoppedCard}`}
            {...(view.card.title ? { 'aria-labelledby': cardId } : {})}
          >
            {view.card.title ? (
              <Heading level={2} size="s" id={cardId}>
                {view.card.title}
              </Heading>
            ) : null}
            {view.card.list.length ? (
              <ul className={styles.notices} data-v2-jobs="">
                {view.card.list.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : null}
            {view.card.lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
            {view.card.action ? (
              <div>
                <Button variant="primary" href={view.card.action.href}>
                  {view.card.action.label}
                </Button>
              </div>
            ) : null}
          </Card>
          {view.leave ? <p className={styles.notices}>{view.leave}</p> : null}
        </div>
      </main>
    </PageShell>
  );
}
