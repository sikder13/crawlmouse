import type { ReactElement, ReactNode } from 'react';
import type { StatusLineView } from '../../../lib/v2/view/status-line';
import type { Level } from '../../../lib/v2/view/timeline-day';
import { Button } from '../Button';
import styles from './StatusPill.module.css';

export type { Level };

/** Each level is a colour and a shape, and says its name (rule 7). */
export const LEVELS: Readonly<
  Record<
    Level,
    { name: string; shape: 'square' | 'diamond' | 'dot'; tone: 'bad' | 'warn' | 'neutral' | 'ok' }
  >
> = {
  urgent: { name: 'Urgent', shape: 'square', tone: 'bad' },
  worth_knowing: { name: 'Worth knowing', shape: 'diamond', tone: 'warn' },
  for_the_record: { name: 'For the record', shape: 'dot', tone: 'neutral' },
  recovered: { name: 'Recovered', shape: 'square', tone: 'ok' },
};

const SHAPES: Record<(typeof LEVELS)[Level]['shape'], () => ReactElement> = {
  square: () => <rect x="0.5" y="0.5" width="9" height="9" fill="currentColor" />,
  diamond: () => <polygon points="5,0 10,5 5,10 0,5" fill="currentColor" />,
  dot: () => <circle cx="5" cy="5" r="4.5" fill="currentColor" />,
};

function Shape({ shape }: { shape: keyof typeof SHAPES }) {
  return (
    <svg
      className={styles.glyph}
      viewBox="0 0 10 10"
      aria-hidden="true"
      focusable="false"
      data-v2-shape={shape}
    >
      {SHAPES[shape]()}
    </svg>
  );
}

/** A level's pill. `label` replaces the level's own name where a row says more ("Blocked"). */
export function StatusPill({ level, label }: { level: Level; label?: string }) {
  const { name, shape, tone } = LEVELS[level];
  return (
    <span className={`${styles.pill} ${styles[tone]}`} data-v2-level={level}>
      <Shape shape={shape} />
      {label ?? name}
    </span>
  );
}

const STATE_TONE = { unchanged: 'ok', urgent: 'bad', unchecked: 'neutral' } as const;

/**
 * The status line: what the last watch found, in one sentence, and the one place to go next. The
 * urgent state's way on is a button, the other two's a link. Its words are `statusLine`'s. `control`
 * takes the link's place where the way on acts on the page and does not lead off it.
 */
export function StatusLine({ data, control }: { data: StatusLineView; control?: ReactNode }) {
  return (
    <div className={styles.line} data-v2-status-line={data.state}>
      <span className={`${styles.mark} ${styles[`${STATE_TONE[data.state]}Text`]}`}>
        <Shape shape={data.state === 'urgent' ? 'square' : 'dot'} />
      </span>
      <p className={styles.sentence}>{data.sentence}</p>
      {control ? (
        control
      ) : data.state === 'urgent' ? (
        <Button size="sm" href={data.action.href}>
          {data.action.label}
        </Button>
      ) : (
        <a href={data.action.href} className={styles.go}>
          {data.action.label}
        </a>
      )}
    </div>
  );
}
