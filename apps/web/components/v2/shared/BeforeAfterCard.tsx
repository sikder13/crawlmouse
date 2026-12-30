import type { ReactNode } from 'react';
import type { ActionView } from '../../../lib/v2/view/account-actions';
import { Card } from '../Card';
import { Heading } from '../Heading';
import { ActionControl } from '../screens/account/ActionControl';
import { StatusPill, type Level } from './StatusPill';
import styles from './BeforeAfterCard.module.css';

/** The card's two answers to an event. */
export const ON_IT = "I'm on it";
export const INTENDED = 'This is intended';

export interface BeforeAfterCardProps {
  level: Level;
  title: string;
  /** One line under the title: the site, the pages, when it was seen. */
  meta: string;
  /** `day` is "Sat 26 Dec", in the account's zone. */
  before: { day: string; body: ReactNode };
  after: { day: string; body: ReactNode };
  cause: ReactNode;
  next: ReactNode;
  tested: ReactNode;
  /** Where the two answers post. Left out, the card has no buttons: a button always acts. */
  actions?: { onIt: ActionView; intended: ActionView };
}

/** One change, as it was and as it is: what likely caused it, what to do, and what we tested. */
export function BeforeAfterCard({
  level,
  title,
  meta,
  before,
  after,
  cause,
  next,
  tested,
  actions,
}: BeforeAfterCardProps) {
  return (
    <Card as="article" className={styles.card}>
      <header className={styles.head}>
        <StatusPill level={level} />
        <Heading level={2} size="s">
          {title}
        </Heading>
        <p className={styles.meta}>{meta}</p>
      </header>
      <div className={styles.panels}>
        {(
          [
            ['Before', before],
            ['After', after],
          ] as const
        ).map(([when, panel]) => (
          <section key={when} className={styles.panel} aria-label={`${when}, ${panel.day}`}>
            <p className={styles.when}>{`${when}, ${panel.day}`}</p>
            <div className={styles.body}>{panel.body}</div>
          </section>
        ))}
      </div>
      <dl className={styles.facts}>
        <dt>Likely cause</dt>
        <dd>{cause}</dd>
        <dt>Next step</dt>
        <dd>{next}</dd>
        <dt>What we tested</dt>
        <dd>{tested}</dd>
      </dl>
      {actions ? (
        <div className={styles.actions}>
          <ActionControl action={{ ...actions.onIt, label: ON_IT }} />
          <ActionControl action={{ ...actions.intended, label: INTENDED }} variant="quiet" />
        </div>
      ) : null}
    </Card>
  );
}
