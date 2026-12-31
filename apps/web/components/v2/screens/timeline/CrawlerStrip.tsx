import type { ReactElement } from 'react';
import { TIMELINE_COPY } from '../../../../lib/v2/copy/timeline';
import {
  STRIP_DAYS,
  type CrawlerStrip as Strip,
  type StripAccess,
} from '../../../../lib/v2/view/timeline';
import { Card } from '../../Card';
import { Table } from '../../Table';
import { VisuallyHidden } from '../../VisuallyHidden';
import { CardHead } from '../account/parts';
import shared from '../account/AccountScreen.module.css';
import stack from '../../shared/TimelineTable.module.css';
import styles from './TimelineScreen.module.css';

const COPY = TIMELINE_COPY.strip;

/** Each state is a shape as well as a colour (rule 7). */
const MARKS: Record<StripAccess, () => ReactElement> = {
  allowed: () => <circle cx="5" cy="5" r="4.5" fill="currentColor" />,
  blocked: () => <rect x="0.5" y="0.5" width="9" height="9" fill="currentColor" />,
  challenged: () => <polygon points="5,0 10,5 5,10 0,5" fill="currentColor" />,
  refused: () => <polygon points="5,0.5 10,9.5 0,9.5" fill="currentColor" />,
  not_checked: () => <circle cx="5" cy="5" r="3.75" fill="none" stroke="currentColor" />,
};
const STATES = Object.keys(MARKS) as StripAccess[];

/** The verdicts a mark that says "Blocked" stands for (FACTS I2). */
const vouch = (access: StripAccess) =>
  access === 'blocked' ? { 'data-v2-verdicts': 'disallowed_by_robots blocked_by_ua_rule' } : {};

function Mark({ access }: { access: StripAccess }) {
  return (
    <svg
      className={`${styles.mark} ${styles[access]}`}
      viewBox="0 0 10 10"
      aria-hidden="true"
      focusable="false"
      data-v2-access={access}
    >
      {MARKS[access]()}
    </svg>
  );
}

/** A crawler's newest result, and the day it is from when that is not today. */
function Latest({ strip: { days, latest } }: { strip: Strip }) {
  const access = latest?.access ?? 'not_checked';
  const name = COPY.access[access];
  return (
    <span className={styles.state} {...vouch(access)}>
      <Mark access={access} />
      <span>
        {latest && latest.day !== days.at(-1)!.day ? COPY.latest(name, latest.day) : name}
      </span>
    </span>
  );
}

/** Each crawler's access day by day, and when those results start (`stripStart` of the view). */
export function CrawlerStrip({
  strip,
  start,
  days,
}: {
  strip: readonly Strip[];
  start: string | null;
  /** How many days the table below shows. */
  days: number;
}) {
  const read = strip.some((c) => c.days.some((d) => d.access !== 'not_checked'));
  return (
    <Card as="section" className={shared.panel}>
      <CardHead title={COPY.title} sub={read ? COPY.sub(strip[0]!.days.length, days) : null} />
      {read ? (
        <>
          {start ? <p className={styles.none}>{start}</p> : null}
          <div className={stack.stacked}>
            <Table
              shade
              label={COPY.title}
              rowHeader
              roles
              className={shared.rowHeaded}
              columns={COPY.columns.map((header, i) => ({ header, mono: i === 0 }))}
              rows={strip.map((c) => ({
                key: c.crawler,
                cells: [
                  c.crawler,
                  <ol key="d" className={styles.days}>
                    {c.days.map((d) => (
                      <li key={d.day} {...vouch(d.access)}>
                        <Mark access={d.access} />
                        <VisuallyHidden>{COPY.mark(d.day, COPY.access[d.access])}</VisuallyHidden>
                      </li>
                    ))}
                  </ol>,
                  <Latest key="l" strip={c} />,
                ],
              }))}
            />
          </div>
          <ul className={`${shared.foot} ${styles.legend}`} aria-label={COPY.legend}>
            {STATES.map((access) => (
              <li key={access} className={styles.state} {...vouch(access)}>
                <Mark access={access} />
                {COPY.access[access]}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className={styles.none}>
          {COPY.none(STRIP_DAYS)}
          {start ? ` ${start}` : null}
        </p>
      )}
    </Card>
  );
}
