import { Card } from '../../Card';
import { VisuallyHidden } from '../../VisuallyHidden';
import layout from '../../layout.module.css';
import shell from '../../PageShell.module.css';
import frame from '../../AccountShell.module.css';
import proof from '../proof/ProofScreen.module.css';
import styles from './RouteSkeleton.module.css';

/**
 * What a page is shaped like while it loads (U-1):
 * - `list`: the page's header, then cards that each hold a table (Dashboard, Reports, Clients,
 *   Alerts, Changes, Seats).
 * - `detail`: the header, two summary cards side by side, then a table card (a site, a client).
 * - `settings`: the header, then a card of form fields.
 * - `document`: a report's page, with no rail (the proof page). It is drawn with ProofScreen's own
 *   classes (its column's 28px and 48px padding and 16px gaps, the breadcrumb row, the meta line
 *   over the title, its cards), so the page arrives where the placeholder stood.
 */
export type SkeletonShape = 'list' | 'detail' | 'settings' | 'document';

export interface RouteSkeletonProps {
  shape: SkeletonShape;
  /** What is loading, for screen readers: "Loading {label}". */
  label: string;
}

/** The number of table rows a card's placeholder draws. */
const ROWS = 4;
/** The number of rail links the rail's placeholder draws. */
const RAIL_LINKS = 6;

function Bar({ w, className }: { w: 's' | 'm' | 'l'; className?: string }) {
  return (
    <span
      className={[styles.bar, styles[w], className].filter(Boolean).join(' ')}
      data-v2-skeleton-bar=""
    />
  );
}

function Header() {
  return (
    <div className={styles.header} data-v2-skeleton-header="">
      <Bar w="m" className={styles.title} />
      <Bar w="l" />
    </div>
  );
}

function TableCard() {
  return (
    <Card className={styles.card}>
      <Bar w="s" className={styles.cardTitle} />
      <div className={styles.rows}>
        {Array.from({ length: ROWS }, (_, i) => (
          <div key={i} className={styles.row} data-v2-skeleton-row="">
            <Bar w="m" />
            <Bar w="s" className={styles.cell} />
            <Bar w="s" className={styles.num} />
          </div>
        ))}
      </div>
    </Card>
  );
}

function SummaryCard() {
  return (
    <Card className={styles.card}>
      <Bar w="s" className={styles.cardTitle} />
      <Bar w="s" className={styles.figure} />
      <Bar w="l" />
    </Card>
  );
}

function FormCard() {
  return (
    <Card className={styles.card}>
      <Bar w="s" className={styles.cardTitle} />
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className={styles.field} data-v2-skeleton-field="">
          <Bar w="s" />
          <span className={styles.input} />
        </div>
      ))}
    </Card>
  );
}

function Body({ shape }: { shape: SkeletonShape }) {
  if (shape === 'settings') {
    return (
      <>
        <Header />
        <FormCard />
      </>
    );
  }
  if (shape === 'detail') {
    return (
      <>
        <Header />
        <div className={styles.pair}>
          <SummaryCard />
          <SummaryCard />
        </div>
        <TableCard />
      </>
    );
  }
  if (shape === 'document') {
    // The proof page's own classes: its breadcrumb row, its meta line over the title, its cards.
    return (
      <>
        <div className={`${proof.crumb} ${styles.crumb}`} data-v2-skeleton-crumb="">
          <Bar w="s" />
          <span className={styles.pill} />
        </div>
        <div className={proof.head} data-v2-skeleton-header="">
          <Bar w="m" className={styles.meta} />
          <Bar w="l" className={styles.docTitle} />
        </div>
        <div className={proof.card} data-v2-skeleton-card="">
          <Bar w="s" className={styles.cardTitle} />
          <Bar w="l" />
          <Bar w="m" />
        </div>
        <div className={proof.card} data-v2-skeleton-card="">
          <Bar w="s" className={styles.cardTitle} />
          <div className={styles.rows}>
            {Array.from({ length: ROWS }, (_, i) => (
              <div key={i} className={styles.row} data-v2-skeleton-row="">
                <Bar w="m" />
                <Bar w="s" className={styles.cell} />
              </div>
            ))}
          </div>
        </div>
      </>
    );
  }
  return (
    <>
      <Header />
      <TableCard />
      <TableCard />
    </>
  );
}

/**
 * A signed-in page while it loads: the account frame the page is drawn in (the rail, the top bar
 * and the page column, with AccountShell's own classes so nothing moves when the page arrives),
 * and grey bars in place of the header, cards and table rows. It is a polite live region marked
 * busy, read as "Loading {label}". It has no motion: the bars are still, so reduced motion has
 * nothing to turn off (rule 10 forbids infinite motion).
 */
export function RouteSkeleton({ shape, label }: RouteSkeletonProps) {
  const status = (
    <div
      className={styles.status}
      role="status"
      aria-live="polite"
      aria-busy="true"
      data-v2-skeleton={shape}
    >
      <VisuallyHidden>{`Loading ${label}`}</VisuallyHidden>
      <div
        className={`${styles.body} ${shape === 'document' ? styles.documentBody : ''}`}
        aria-hidden="true"
      >
        <Body shape={shape} />
      </div>
    </div>
  );
  if (shape === 'document') {
    return (
      <div className={shell.shell} data-v2-shell="">
        <main className={`${layout.wrap} ${proof.main}`}>{status}</main>
      </div>
    );
  }
  return (
    <div className={`${shell.shell} ${frame.frame}`} data-v2-shell="" data-v2-account-shell="">
      <aside className={frame.rail} aria-hidden="true">
        <Bar w="m" className={styles.brand} />
        <div className={frame.nav}>
          {Array.from({ length: RAIL_LINKS }, (_, i) => (
            <span key={i} className={styles.railLink} data-v2-skeleton-rail="" />
          ))}
        </div>
      </aside>
      <div className={frame.content}>
        <div className={frame.bar} aria-hidden="true">
          <Bar w="m" />
        </div>
        <main className={frame.main}>{status}</main>
      </div>
    </div>
  );
}
