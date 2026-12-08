import { ADDRESS_FORM_LABEL, NOT_FOUND_COPY as COPY } from '@/lib/v2/copy/not-found';
import { Button } from '../../Button';
import { Heading } from '../../Heading';
import { PageShell } from '../../PageShell';
import { LOG_IN, MARKETING_NAV } from '../../footer-links';
import layout from '../../layout.module.css';
import { AuditForm } from '../home/AuditForm';
import { ReasonCard } from '../support/ReasonCard';
import styles from '../support/ErrorLayout.module.css';
import '@/styles/v2/tokens.css';

const OPEN_GATES = Object.freeze({ checksPublic: true });

const REASONS = COPY.reasons;

/**
 * The site's 404 in the v2 shell (RC-20, F-026; D2's v2-404.html, screen 1): where you are, the
 * address form to start an audit from here, Pricing and Help, and the usual reasons a page is not
 * found. The H1 and the page's metadata are production's (§13); the lede and the rest are D2's.
 */
export function NotFoundScreen() {
  return (
    <PageShell
      nav={MARKETING_NAV}
      // Rendered in the browser, which cannot read the server's flags. The v2 404 is shown only
      // while V2_CHECKS_PUBLIC is on (app/not-found.tsx), so the gated links are open.
      footerGates={OPEN_GATES}
      actions={
        <Button variant="quiet" href={LOG_IN.href}>
          {LOG_IN.label}
        </Button>
      }
    >
      <main className={`${layout.wrap} ${styles.page}`}>
        <div className={styles.grid}>
          <div className={styles.main}>
            <p className={styles.code}>404</p>
            <Heading level={1} size="l" className={`${styles.title} ${styles.titleShell}`}>
              {COPY.title}
            </Heading>
            <p className={styles.lede}>{COPY.lead}</p>
            <AuditForm
              fieldId="not-found-site"
              label="Audit a site"
              fieldLabel={ADDRESS_FORM_LABEL}
              primary
              start
              className={styles.formRow}
              inputClassName={styles.formField}
              buttonClassName={styles.formButton}
            />
            <div className={styles.actions}>
              {COPY.links.map((l) => (
                <Button key={l.href} variant="quiet" href={l.href}>
                  {l.label}
                </Button>
              ))}
            </div>
          </div>
          <ReasonCard
            title={REASONS.title}
            rows={[
              REASONS.typing,
              {
                term: REASONS.email.term,
                text: (
                  <>
                    {REASONS.email.before}{' '}
                    <a href={REASONS.email.link.href}>{REASONS.email.link.label}</a>{' '}
                    {REASONS.email.after}
                  </>
                ),
              },
              REASONS.old,
            ]}
          />
        </div>
      </main>
    </PageShell>
  );
}
