import { Button } from '../../Button';
import { Heading } from '../../Heading';
import { PageShell } from '../../PageShell';
import { SUPPORT_COPY } from '../../../../lib/v2/copy/support';
import {
  supportLines,
  supportMailto,
  supportPrompt,
  type SupportRequest,
} from '../../../../lib/v2/support/mailto';
import layout from '../../layout.module.css';
import { ReasonCard, type ReasonCardRow } from './ReasonCard';
import styles from './ErrorLayout.module.css';

const COPY = SUPPORT_COPY.error;

export interface ErrorScreenProps {
  /**
   * What the support email carries: the page's path, the ids it names, the Sentry event id once it
   * is reported (null until then, or if it was not) and the error's digest.
   */
  request: SupportRequest;
  onRetry: () => void;
}

/**
 * What the card says the email carries: the email's own id lines (`supportLines`), the reference
 * described rather than repeated, then the line the reader starts from. A field the email drops is
 * not listed.
 */
export function emailRows(request: SupportRequest): ReasonCardRow[] {
  const ids = supportLines(request).map((line) =>
    line.field === 'eventId'
      ? { term: COPY.email.reference.term, text: COPY.email.reference.text }
      : { term: line.label, text: <span className={styles.num}>{line.value}</span> },
  );
  return [...ids, { term: COPY.email.firstLine, text: supportPrompt(request) }];
}

/**
 * The signed-in area's error screen (CC-33 D5; D2's v2-404.html, screens 5 and 6): what happened in
 * one sentence, a retry, the support link, the error's reference or where it will appear, and what
 * the support email already says. Its footer is left out, as on the door's pages, since a client
 * screen cannot read the flags the footer's links follow.
 */
export function ErrorScreen({ request, onRetry }: ErrorScreenProps) {
  const eventId = request.eventId ?? null;
  return (
    <PageShell header="app" footer={false}>
      <main className={`${layout.wrap} ${styles.page}`}>
        <div className={styles.grid}>
          <div className={styles.main}>
            <Heading level={1} size="l" className={styles.title}>
              {COPY.title}
            </Heading>
            {/* Announced when the boundary replaces the page (U-1): what happened and what to do. */}
            <p className={styles.lede} role="alert">
              {COPY.what}
            </p>
            <div className={styles.actions}>
              <Button variant="primary" onClick={onRetry}>
                {COPY.retry}
              </Button>
              <Button variant="quiet" href={supportMailto(request)}>
                {COPY.support}
              </Button>
            </div>
            <p className={eventId ? styles.referenceId : styles.reference}>
              {eventId ? COPY.reference(eventId) : COPY.referencePending}
            </p>
          </div>
          <ReasonCard title={COPY.email.title} rows={emailRows(request)} />
        </div>
      </main>
    </PageShell>
  );
}
