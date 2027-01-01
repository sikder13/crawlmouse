import type { ReactNode } from 'react';
import type { TimelineDay, TimelineLine } from '../../../lib/v2/view/timeline-day';
import { Table } from '../Table';
import { EvidenceLabel } from './EvidenceLabel';
import { StatusPill } from './StatusPill';
import styles from './TimelineTable.module.css';

export type { TimelineDay };

export const TIMELINE_COLUMNS = [
  'Day',
  'Result',
  'What changed',
  'How it was seen',
  'Who was told',
] as const;

/** What each day's watch found, a row a day. */
export function TimelineTable({
  days,
  label = 'Timeline',
  opened = null,
}: {
  days: readonly TimelineDay[];
  label?: string;
  /** The day a link leads to, whose row carries the link's anchor. */
  opened?: { day: string; anchor: string } | null;
}) {
  const twice = days.find((d, i) => days.findIndex((x) => x.day === d.day) !== i);
  if (twice) throw new Error(`Timeline: ${twice.day} has more than one row`);
  return (
    <div className={styles.stacked}>
      <Table
        shade
        label={label}
        rowHeader
        // A phone lays each row out as a block: the roles keep it read as a table.
        roles
        columns={TIMELINE_COLUMNS.map((header) => ({ header }))}
        rows={days.map((d) => ({
          key: d.day,
          cells: [
            <span
              key="d"
              className={styles.day}
              id={d.day === opened?.day ? opened.anchor : undefined}
            >
              {d.day}
            </span>,
            // The pill says its own name, so a phone does not name its column.
            <StatusPill key="r" level={d.level} label={d.result} />,
            <Named key="c" column={2}>
              <Said text={d.changed} lines={d.changedLines} />
            </Named>,
            // A day nothing looked at has nothing to name on a phone.
            d.seenBy?.length || d.seen.length ? (
              <Named key="s" column={3}>
                <span className={styles.seen}>
                  {d.seenBy?.length ? <span>{d.seenBy.join(', ')}</span> : null}
                  {d.seen.map((kind) => (
                    <EvidenceLabel key={kind} kind={kind} />
                  ))}
                </span>
              </Named>
            ) : null,
            <Named key="t" column={4}>
              <Said text={d.told} lines={d.toldLines} />
            </Named>,
          ],
        }))}
      />
    </div>
  );
}

/** A cell's sentences: a line each where one stands for several, which its disclosure lists. */
function Said({ text, lines }: { text: string; lines?: readonly TimelineLine[] }) {
  if (!lines) return text;
  return (
    <ul className={styles.said}>
      {lines.map((l, i) => (
        <li key={i}>
          {l.text}
          {l.all ? (
            <details className={styles.all}>
              <summary>{l.all.label}</summary>
              <ul>
                {l.all.lines.map((line, n) => (
                  <li key={n}>{line}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** A cell with its column's name before it, which a phone draws and a screen reader has already. */
function Named({ column, children }: { column: number; children: ReactNode }) {
  return (
    <>
      <span className={styles.cellName} aria-hidden="true">
        {TIMELINE_COLUMNS[column]}
      </span>
      {children}
    </>
  );
}
