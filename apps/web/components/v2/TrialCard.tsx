import type { ReactNode } from 'react';
import styles from './TrialCard.module.css';

export interface TrialCardProps {
  /** "Pro, trial · ends Sat 7 Nov". */
  title: string;
  /** "8 days left". */
  left: string;
  /**
   * `left` describes the plan ("25 client sites · 5 seats") rather than counting its days, so the
   * short window's card leaves it out with the note.
   */
  leftIsDetail?: boolean;
  /**
   * What happens when the trial ends. Hidden on a phone, where the card is one line, and in a
   * window under 800px tall, where the rail has no room for it. Null leaves the line out (the Agency plan card of a seat that is not shown the renewal).
   */
  note: string | null;
  /** Beside the days left: the billing link on the first run. */
  aside?: ReactNode;
  /** Under the note: keeping the plan. */
  children?: ReactNode;
}

/**
 * The rail's trial banner: when the trial ends, how long is left, and what Free keeps. On a phone
 * it is a single strip with the action still in reach (DESIGN-LOCK §6, phone rules). The Agency
 * plan card is drawn with it too: the plan and its price, what it keeps, and the renewal.
 */
export function TrialCard({
  title,
  left,
  leftIsDetail = false,
  note,
  aside,
  children,
}: TrialCardProps) {
  return (
    <div className={styles.card} data-v2-trial-card="">
      <div className={styles.title}>{title}</div>
      <div className={styles.left}>
        {leftIsDetail ? <span className={styles.detail}>{left}</span> : left}
        {aside ? (
          <>
            {' '}
            <span className={styles.aside}>{aside}</span>
          </>
        ) : null}
      </div>
      {note === null ? null : (
        <div className={styles.note} data-v2-phone-secondary="">
          {note}
        </div>
      )}
      {children ? <div className={styles.actions}>{children}</div> : null}
    </div>
  );
}
