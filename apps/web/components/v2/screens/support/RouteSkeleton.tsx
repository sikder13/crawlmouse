import { SignOutForm } from '../../../auth/SignOutForm';
import { ACCOUNT_RAIL_ID, SIGN_OUT, SKIP_TO_PAGE } from '../../AccountShell';
import { BrandLink } from '../../BrandLink';
import { Card } from '../../Card';
import { FeedbackButton } from '../../FeedbackButton';
import { ShellMenu } from '../../ShellMenu';
import { VisuallyHidden } from '../../VisuallyHidden';
import layout from '../../layout.module.css';
import shell from '../../PageShell.module.css';
import frame from '../../AccountShell.module.css';
import { REPORT_BACK } from '../../../../lib/v2/copy/proof';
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
    // The proof page's own classes: its meta line over the title, and its cards. The breadcrumb's
    // row stands before this region, with its real way back.
    return (
      <>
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
 * The lower part of a page that is already drawn, while its records are read (issue #773): the same
 * still bars as the page's own placeholder, in two table cards, read as "Loading {label}".
 */
export function SectionsSkeleton({ label }: { label: string }) {
  return (
    <div
      className={styles.status}
      role="status"
      aria-live="polite"
      aria-busy="true"
      data-v2-skeleton="sections"
    >
      <VisuallyHidden>{`Loading ${label}`}</VisuallyHidden>
      <div className={styles.body} aria-hidden="true">
        <TableCard />
        <TableCard />
      </div>
    </div>
  );
}

/**
 * A signed-in page while it loads. What does not depend on the page's data stays real, so the
 * reader keeps the way out and the brand while the page arrives: in the account frame the skip
 * link, the brand link (rail and top bar), the phone menu, Feedback and Log out, all as
 * AccountShell draws them; on a report's page its "Back to Reports" link. What does depend on the
 * data (the rail's links, the title, the header, cards and table rows) is grey bars, in the page's
 * own classes so nothing moves when the page arrives. The bars sit in a polite live region marked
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
    // The proof page (no Crawlmouse header, `data-v2-proof`), with its breadcrumb's way back, as the
    // signed-in report page draws it; the site's name and the read-only pill are bars until it loads.
    return (
      <div className={shell.shell} data-v2-shell="" data-v2-proof="">
        <main className={`${layout.wrap} ${proof.main}`}>
          <nav
            className={`${proof.crumb} ${styles.crumb}`}
            aria-label="Breadcrumb"
            data-v2-skeleton-crumb=""
          >
            <ol>
              <li data-v2-proof-back="">
                <a href={REPORT_BACK.href}>{REPORT_BACK.label}</a>
              </li>
              <li aria-hidden="true">
                <Bar w="s" className={styles.crumbSite} />
              </li>
            </ol>
            <div className={proof.pact} aria-hidden="true">
              <span className={styles.pill} />
            </div>
          </nav>
          {status}
        </main>
      </div>
    );
  }
  return (
    <div className={`${shell.shell} ${frame.frame}`} data-v2-shell="" data-v2-account-shell="">
      <a href="#account-main" className={frame.skip} data-v2-sr-only="">
        {SKIP_TO_PAGE}
      </a>
      <aside id={ACCOUNT_RAIL_ID} className={frame.rail} aria-label="Account">
        <div className={frame.brand}>
          <BrandLink app />
        </div>
        <div className={frame.nav} aria-hidden="true">
          {Array.from({ length: RAIL_LINKS }, (_, i) => (
            <span key={i} className={styles.railLink} data-v2-skeleton-rail="" />
          ))}
        </div>
        <div className={frame.foot} data-v2-rail-foot="">
          <FeedbackButton className={frame.footButton} />
          <div className={frame.me} data-v2-rail-me="">
            <span className={frame.signOut}>
              <SignOutForm>
                <button type="submit" className={frame.logOut}>
                  {SIGN_OUT}
                </button>
              </SignOutForm>
            </span>
          </div>
        </div>
      </aside>
      <div className={frame.content}>
        <header className={frame.bar} data-v2-top-bar="">
          <span className={frame.barBrand}>
            <BrandLink app repeat />
          </span>
          <span className={styles.barTitle} aria-hidden="true">
            <Bar w="l" />
          </span>
          <ShellMenu railId={ACCOUNT_RAIL_ID} />
        </header>
        <main id="account-main" className={frame.main}>
          {status}
        </main>
      </div>
    </div>
  );
}
