import type { ReactNode } from 'react';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import layout from '../../layout.module.css';
import styles from './SegmentScreen.module.css';
import own from './SignalFixes.module.css';

/**
 * "Fix these" for Signals, in the 092 pattern (CTO note 094). The shared `FixThese` in SegmentParts
 * draws a section's fixes (`SectionFixesView`); the signals that count are not fixes in that list,
 * so Signals ranks its missing ones here, in the same order and look.
 */

export interface FixItem {
  key: string;
  title: string;
  /** What to do, then why: the two sentences under the title. */
  text: ReactNode;
  /** The estimated effect, when the data has one; left out otherwise (094: no invented figure). */
  effect?: ReactNode;
  action?: ReactNode;
  /** What the check saw, folded under the row. */
  evidence?: ReactNode;
}

export function SignalFixes({
  items,
  empty,
  aside,
}: {
  items: FixItem[];
  /** Said in place of the list when there is nothing to fix. */
  empty: string;
  aside?: ReactNode;
}) {
  return (
    <Card as="section" className={styles.panel} data-v2-fix-these="">
      <div className={`${layout.row} ${own.head}`}>
        <Heading level={2} size="s">
          Fix these
        </Heading>
        {aside ? <span className={own.aside}>{aside}</span> : null}
      </div>
      {items.length ? (
        <ol className={own.fixes}>
          {items.map((f, i) => (
            <li key={f.key} className={own.fix}>
              <span className={own.rank}>{i + 1}</span>
              <div className={own.fixBody}>
                <div className={own.fixTop}>
                  <Heading level={3} size="s" className={own.fixTitle}>
                    {f.title}
                  </Heading>
                  {f.effect ? <span className={own.effect}>{f.effect}</span> : null}
                  {f.action ? <span className={own.action}>{f.action}</span> : null}
                </div>
                <div className={own.fixText}>{f.text}</div>
                {f.evidence ? (
                  <details className={own.evidence}>
                    <summary>Evidence</summary>
                    <div className={own.evidenceBody}>{f.evidence}</div>
                  </details>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className={own.empty}>{empty}</p>
      )}
    </Card>
  );
}
