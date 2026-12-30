'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '../../Button';
import { StatusPill } from '../../StatusPill';
import { Table, type TableColumn } from '../../Table';
import type { PillView, UnsavedView } from '../../../../lib/v2/view/incidents';
import styles from './Incidents.module.css';

/**
 * Controls whose routes are not built yet (issue #646). A press marks the control, says in the live
 * region that nothing was saved or sent, and calls nothing; a second press takes the mark away.
 */
export function UnsavedControls({ controls }: { controls: readonly UnsavedView[] }) {
  const [pressed, setPressed] = useState<string | null>(null);
  if (!controls.length) return null;
  return (
    <>
      {controls.map((c) => (
        <Button
          key={c.label}
          pressed={pressed === c.label}
          onClick={() => setPressed((p) => (p === c.label ? null : c.label))}
        >
          {c.label}
        </Button>
      ))}
      <span role="status" className={styles.said}>
        {controls.find((c) => c.label === pressed)?.said}
      </span>
    </>
  );
}

/** "Send a test alert", in the top bar: a press says that nothing was sent. */
export function TestAlert({ test }: { test: UnsavedView }) {
  const [said, setSaid] = useState(false);
  return (
    <div className={styles.test}>
      <span role="status" className={styles.said}>
        {said ? test.said : null}
      </span>
      <Button onClick={() => setSaid(true)}>{test.label}</Button>
    </div>
  );
}

/** A pill with a line under it. */
export function PillNote({ pill, note }: { pill: PillView; note?: string | null }) {
  return (
    <span className={styles.stack}>
      <StatusPill state={pill.state}>{pill.label}</StatusPill>
      {note ? <span className={styles.note}>{note}</span> : null}
    </span>
  );
}

/**
 * The shared Table, which scrolls in its own frame where it does not fit; on a phone each row is
 * stacked, and each cell carries its column's name. `rowHeader` is the column that names the row.
 */
export function StackedTable({
  label,
  columns,
  rowHeader,
  numeric,
  wide = false,
  rows,
}: {
  label: string;
  columns: readonly string[];
  rowHeader: number;
  /** The column whose values are right-aligned figures. */
  numeric?: number;
  /** Six columns rather than four or five: a wider least width before it scrolls. */
  wide?: boolean;
  rows: { key: string; cells: ReactNode[] }[];
}) {
  const cols: TableColumn[] = columns.map((header, i) => ({ header, numeric: i === numeric }));
  return (
    <Table
      shade
      roles
      label={label}
      rowHeader={rowHeader}
      className={`${styles.table} ${wide ? styles.wide : ''}`}
      columns={cols}
      rows={rows.map((r) => ({
        key: r.key,
        cells: r.cells.map((cell, i) => (
          <div key={i} className={styles.cell}>
            <span className={styles.label} aria-hidden="true">
              {columns[i]}
            </span>
            {cell}
          </div>
        )),
      }))}
    />
  );
}
