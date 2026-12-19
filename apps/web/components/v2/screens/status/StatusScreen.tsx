import { SUPPORT_EMAIL } from '@/lib/v2/copy/support';
import { ANSWERING, type HealthReport } from '@/lib/v2/ops/health';
import { LongformFrame } from '../legal/LongformScreen';
import styles from './StatusScreen.module.css';

/**
 * `/status` on the long-form template, narrow (D2's v2-pages.html, handoff footer-pages.md §4): the
 * title and its line, the two facts as cards, the support line. The words are v1's page's
 * (`app/status/page.tsx`); the report is the one the serving deployment gives (`healthReport`), so
 * the page answering is the state it reports.
 */
export function StatusScreen({ report }: { report: HealthReport }) {
  return (
    <LongformFrame>
      <main className={styles.main} data-v2-status="">
        <h1 className={styles.title}>Crawlmouse status</h1>
        <p className={styles.lead}>This page shows what it measures, and says what it does not.</p>

        <div className={styles.card} data-status-measured="website">
          <p className={styles.state}>Website: {ANSWERING}</p>
          <p className={styles.fact}>
            This page was rendered by the deployment serving crawlmouse.com when you loaded it:
            version {report.version},{' '}
            {report.commit === null ? 'commit not known' : `commit ${report.commit}`}.
          </p>
        </div>

        <div className={styles.card}>
          <p className={styles.fact}>Audits, email and billing are not monitored on this page.</p>
        </div>

        <p className={styles.support}>
          If something looks wrong, email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
        </p>
      </main>
    </LongformFrame>
  );
}
