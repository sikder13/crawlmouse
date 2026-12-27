import type { ReactNode } from 'react';
import { Heading } from '../../Heading';
import type { GradeCell } from '../../../../lib/v2/view/checks';
import { ESTIMATED } from '../../../../lib/v2/view/ai-estimate';
import styles from './AccountScreen.module.css';

/** "B 79" in a table cell: the letter, in the bad tone for D and F, and the score in the data face. */
export function GradeText({
  grade,
  withheld = false,
}: {
  grade: GradeCell | null;
  withheld?: boolean;
}) {
  if (!grade) return <span className={styles.muted}>{withheld ? 'withheld' : '—'}</span>;
  return (
    <>
      <span className={grade.tone === 'bad' ? styles.bad : undefined}>{grade.letter}</span>{' '}
      <span className={styles.score}>{grade.score}</span>
      {grade.estimated ? <span className={styles.muted}> {ESTIMATED}</span> : null}
    </>
  );
}

/**
 * A card's head row: its heading (a problem the reader has, rule 11), a line under it, and actions.
 * The heading is 15px. `large` leaves it at Heading's own 18px, as on the dashboard and Settings.
 */
export function CardHead({
  title,
  sub,
  large = false,
  children,
}: {
  title: string;
  sub?: string | null;
  large?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={styles.head}>
      <div>
        <Heading level={2} size="s" className={large ? undefined : styles.h2}>
          {title}
        </Heading>
        {sub ? <div className={styles.sub}>{sub}</div> : null}
      </div>
      {children ? <div className={styles.headActions}>{children}</div> : null}
    </div>
  );
}
