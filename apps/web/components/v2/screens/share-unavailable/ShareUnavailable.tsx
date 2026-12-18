import '../../../../styles/v2/tokens.css';
import { PageShell } from '../../PageShell';
import { ReportViewBeacon } from '../public-report/ReportViewBeacon';
import styles from './ShareUnavailable.module.css';

/**
 * S-13: the neutral page a share link shows when it has expired, was revoked, was hidden or taken
 * down, or could not be read safely. It is the same page for every one of those, and it carries
 * nothing of the report: no host, no grade, no finding, no id.
 */
export function ShareUnavailable({ slug }: { slug?: string }) {
  return (
    <PageShell>
      {slug ? <ReportViewBeacon slug={slug} share /> : null}
      <main className={styles.main} data-v2-share-unavailable="">
        <section className={styles.card}>
          <h1>This report is no longer available</h1>
          <p>
            The link has expired or was withdrawn by the person who shared it. Ask them for a new
            link.
          </p>
          <p className={styles.own}>
            Want to check your own site? <a href="/?ref=share">Run a free check with Crawlmouse</a>
          </p>
        </section>
      </main>
    </PageShell>
  );
}
