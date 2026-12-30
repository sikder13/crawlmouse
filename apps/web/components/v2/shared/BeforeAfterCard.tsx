import { Fragment, type ReactNode } from 'react';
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
  /** `day` is "Sat 26 Dec", in the account's zone; left out where it is not known. */
  before: { day?: string; body: ReactNode };
  after: { day?: string; body: ReactNode };
  /** Each is left out where the record does not say it, and its row with it. */
  cause?: ReactNode;
  next?: ReactNode;
  tested?: ReactNode;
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
  const facts = (
    [
      ['Likely cause', cause],
      ['Next step', next],
      ['What we tested', tested],
    ] as const
  ).filter(([, said]) => said !== undefined);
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
        ).map(([side, panel]) => {
          const when = panel.day === undefined ? side : `${side}, ${panel.day}`;
          return (
            <section key={side} className={styles.panel} aria-label={when}>
              <p className={styles.when}>{when}</p>
              <div className={styles.body}>{panel.body}</div>
            </section>
          );
        })}
      </div>
      {facts.length > 0 ? (
        <dl className={styles.facts}>
          {facts.map(([name, said]) => (
            <Fragment key={name}>
              <dt>{name}</dt>
              <dd>{said}</dd>
            </Fragment>
          ))}
        </dl>
      ) : null}
      {actions ? (
        <div className={styles.actions}>
          <ActionControl action={{ ...actions.onIt, label: ON_IT }} />
          <ActionControl action={{ ...actions.intended, label: INTENDED }} variant="quiet" />
        </div>
      ) : null}
    </Card>
  );
}
