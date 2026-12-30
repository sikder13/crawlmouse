import type { ReactNode } from 'react';
import { Table } from '../Table';
import { EvidenceLabel, type Evidence } from './EvidenceLabel';
import { StatusPill, type Level } from './StatusPill';
import styles from './TimelineTable.module.css';

export interface TimelineDay {
  /** "Sun 27 Dec", in the account's zone: one row for each day. */
  day: string;
  level: Level;
  /** The day's result in a word or two; the level's own name when left out. */
  result?: string;
  changed: string;
  seen: readonly Evidence[];
  told: string;
}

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
}: {
  days: readonly TimelineDay[];
  label?: string;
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
            <span key="d" className={styles.day}>
              {d.day}
            </span>,
            // The pill says its own name, so a phone does not name its column.
            <StatusPill key="r" level={d.level} label={d.result} />,
            <Named key="c" column={2}>
              {d.changed}
            </Named>,
            <Named key="s" column={3}>
              <span className={styles.seen}>
                {d.seen.map((kind) => (
                  <EvidenceLabel key={kind} kind={kind} />
                ))}
              </span>
            </Named>,
            <Named key="t" column={4}>
              {d.told}
            </Named>,
          ],
        }))}
      />
    </div>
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
