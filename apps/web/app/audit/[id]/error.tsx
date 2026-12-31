'use client';

/**
 * An audit page that could not be read in time (e1 note 035; D2's v2-404.html, screen 3): a read
 * that stalled twice (lib/supabase/bounded-fetch.ts) ends here in seconds, with a way to try again,
 * rather than leaving the page blank until the function's limit. It says what happened in plain
 * words, reports the error as the root boundary reports its own, and links support with the page's
 * address, the report's reference and the server's digest. The error's own words are not shown.
 *
 * Try again reads the route again: `router.refresh()` asks the server for it, then `reset()` clears
 * the boundary, in one transition. A reset alone re-renders the payload the browser holds, which
 * threw (SegmentError says why). The page keeps the public header and footer, as D2's screen 3 does;
 * the footer's gated links stay closed, as a client boundary cannot read the flags.
 */
import { startTransition, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import '../../../styles/v2/tokens.css';
import { Button } from '../../../components/v2/Button';
import { Heading } from '../../../components/v2/Heading';
import { PageShell } from '../../../components/v2/PageShell';
import { LOG_IN, MARKETING_NAV } from '../../../components/v2/footer-links';
import layout from '../../../components/v2/layout.module.css';
import { useRefresh } from '../../../components/v2/use-refresh';
import { ReasonCard } from '../../../components/v2/screens/support/ReasonCard';
import styles from '../../../components/v2/screens/support/ErrorLayout.module.css';
import { SUPPORT_COPY } from '../../../lib/v2/copy/support';
import { supportMailto } from '../../../lib/v2/support/mailto';
import { reportToSentry } from '@/lib/sentry-lazy';
import { AUDIT_ERROR_CARD, AUDIT_ERROR_LINE, AUDIT_ERROR_TITLE } from './_lib/failure-copy';

const CLOSED_GATES = Object.freeze({ checksPublic: false });

export default function AuditError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [eventId, setEventId] = useState<string | null>(null);
  const path = usePathname();
  const [, refresh] = useRefresh();
  useEffect(() => {
    let current = true;
    void reportToSentry(error).then((id) => {
      if (current) setEventId(id ?? null);
    });
    return () => {
      current = false;
    };
  }, [error]);
  const support = supportMailto({
    topic: 'error',
    path: path ?? '',
    eventId,
    digest: error.digest ?? null,
  });
  const retry = () =>
    startTransition(() => {
      refresh();
      reset();
    });
  return (
    <PageShell
      nav={MARKETING_NAV}
      footerGates={CLOSED_GATES}
      actions={
        <Button variant="quiet" href={LOG_IN.href}>
          {LOG_IN.label}
        </Button>
      }
    >
      <main className={`${layout.wrap} ${styles.page}`} data-v2-audit-error="">
        <div className={styles.grid}>
          <div className={styles.main}>
            <Heading level={1} size="l" className={`${styles.title} ${styles.titleShell}`}>
              {AUDIT_ERROR_TITLE}
            </Heading>
            <p className={styles.lede}>{AUDIT_ERROR_LINE}</p>
            <div className={styles.actions}>
              <Button variant="primary" onClick={retry}>
                {SUPPORT_COPY.error.retry}
              </Button>
              <Button variant="quiet" href={support}>
                {SUPPORT_COPY.error.support}
              </Button>
            </div>
          </div>
          <ReasonCard title={AUDIT_ERROR_CARD.title} rows={AUDIT_ERROR_CARD.rows} />
        </div>
      </main>
    </PageShell>
  );
}
