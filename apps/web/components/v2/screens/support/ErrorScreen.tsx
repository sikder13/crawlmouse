import { Button } from '../../Button';
import { Heading } from '../../Heading';
import { SUPPORT_COPY } from '../../../../lib/v2/copy/support';
import type { ShellView } from '../../../../lib/v2/view/account-shell';
import { markedFor } from '../../../../lib/v2/view/error-shell';
import {
  supportLines,
  supportMailto,
  supportPrompt,
  type SupportRequest,
} from '../../../../lib/v2/support/mailto';
import { AccountFrame } from '../account/AccountFrame';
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
  /** The account's frame: the reader's own (`viewerShell`), or the menu alone (`menuOnlyShell`). */
  shell: ShellView;
  /** The failed page's `?view=`, which some menu entries' addresses carry (`markedFor`). */
  view?: string | null;
  /** False where `shell` is the menu alone. */
  known?: boolean;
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
 * the support email will include. It stands in the account's frame, the failed page's menu entry
 * marked, so the menu and the account switcher stay in reach.
 */
export function ErrorScreen({
  request,
  onRetry,
  shell,
  view = null,
  known = true,
}: ErrorScreenProps) {
  const eventId = request.eventId ?? null;
  const marked = markedFor(shell, request.path ?? '', view);
  return (
    <AccountFrame shell={marked.shell} currentIs={marked.currentIs} known={known}>
      <div className={`${styles.grid} ${styles.framed}`}>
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
    </AccountFrame>
  );
}
