import type { ReactNode } from 'react';
import styles from './RecordTable.module.css';

export interface RecordColumn {
  header: string;
  /** Data in the mono face (rule 4: mono only for real data). */
  mono?: boolean;
}

export interface RecordRow {
  key: string;
  /** One cell per column. The first cell names the row and is its header. */
  cells: ReactNode[];
}

/**
 * A table of records in a framed box, as the result tabs draw it (d2 research, v2-audit-sections:
 * `.mtx`). On a phone each row becomes a card, and every cell after the first carries its column's
 * name above it, so nothing is hidden and nothing scrolls sideways. The roles are explicit because
 * a browser may drop a table's semantics once its rows are laid out as blocks.
 */
export function RecordTable({
  label,
  columns,
  rows,
}: {
  label: string;
  columns: RecordColumn[];
  rows: RecordRow[];
}) {
  for (const row of rows) {
    if (row.cells.length !== columns.length) {
      throw new Error(
        `RecordTable "${label}": row ${row.key} has ${row.cells.length} cells for ${columns.length} columns`,
      );
    }
  }
  return (
    <div className={styles.frame}>
      <table className={styles.table} aria-label={label} role="table">
        <thead role="rowgroup">
          <tr role="row">
            {columns.map((c) => (
              <th key={c.header} scope="col" role="columnheader">
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => (
            <tr key={row.key} role="row">
              {row.cells.map((cell, i) =>
                i === 0 ? (
                  <th key={i} scope="row" role="rowheader" className={styles.name}>
                    {cell}
                  </th>
                ) : (
                  <td key={i} role="cell" className={columns[i]!.mono ? styles.mono : undefined}>
                    <span className={styles.label} aria-hidden="true">
                      {columns[i]!.header}
                    </span>
                    {cell}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
