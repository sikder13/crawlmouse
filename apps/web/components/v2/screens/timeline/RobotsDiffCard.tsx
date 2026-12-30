import { TIMELINE_COPY } from '../../../../lib/v2/copy/timeline';
import type { RobotsBeforeAfter } from '../../../../lib/v2/view/timeline';
import { BeforeAfterCard } from '../../shared/BeforeAfterCard';
import styles from './TimelineScreen.module.css';

const COPY = TIMELINE_COPY.robots;

/** The lines on one side of the change, under the crawler they are for; drawn as text. */
function Lines({ change, side }: { change: RobotsBeforeAfter; side: 'before' | 'after' }) {
  return change.changes.map((c) => (
    <div key={c.key} className={styles.rules}>
      <p className={styles.ruleFor}>{c.crawler ?? COPY.allCrawlers}</p>
      {c[side].length > 0 ? (
        <ul className={styles.lines}>
          {c[side].map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      ) : (
        <p className={styles.noLines}>{COPY.noLines}</p>
      )}
    </div>
  ));
}

/** The newest robots.txt change, as it was and as it is. It names no cause: none is recorded. */
export function RobotsDiffCard({ change, host }: { change: RobotsBeforeAfter; host: string }) {
  return (
    <BeforeAfterCard
      level={change.level}
      title={COPY.title(change.day)}
      meta={COPY.meta(host, change.at)}
      before={{ body: <Lines change={change} side="before" /> }}
      after={{ day: change.day, body: <Lines change={change} side="after" /> }}
    />
  );
}
