'use client';

import { ADDRESS_FORM_LABEL, AUDIT_NOT_FOUND_COPY as COPY } from '@/lib/v2/copy/not-found';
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

/**
 * An audit or a fix the reader cannot see (D2's v2-404.html, screen 2). It reads the same whether the
 * id names nothing or names something private, so it takes no id and reads nothing (F-127): Log in
 * first, then the address form to start an audit, and why the page might not open. Drawn in the
 * browser (AuditNotFoundIsland), which cannot read the server's flags; it is shown only while
 * V2_CHECKS_PUBLIC is on, so the footer's gated links are open.
 */
export function AuditNotFoundScreen() {
  return (
    <PageShell
      nav={MARKETING_NAV}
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
            <Heading level={1} size="l" className={`${styles.title} ${styles.titleShell}`}>
              {COPY.title}
            </Heading>
            <p className={styles.lede}>{COPY.lead}</p>
            <div className={styles.actions}>
              <Button variant="primary" href={COPY.primary.href}>
                {COPY.primary.label}
              </Button>
            </div>
            <AuditForm
              fieldId="audit-not-found-site"
              label="Audit a site"
              fieldLabel={ADDRESS_FORM_LABEL}
              primary={false}
              start
              className={styles.formRow}
              inputClassName={styles.formField}
              buttonClassName={styles.formButton}
            />
          </div>
          <ReasonCard title={COPY.reasons.title} rows={COPY.reasons.rows} />
        </div>
      </main>
    </PageShell>
  );
}
