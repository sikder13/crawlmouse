import type { ReactNode } from 'react';
import { Table, type TableColumn } from '../../Table';
import shared from '../account/AccountScreen.module.css';
import styles from './AgencyScreen.module.css';

/**
 * A table that scrolls in its own frame and that a phone stacks, so a cell after the first carries
 * its column's name, drawn there only, unless it needs none (`saysName`: a link or a button says it,
 * and the one check's result stands alone under what it measures). The header row is what a screen
 * reader reads, and the roles keep the rows read as a table.
 */
export function StackedTable({
  label,
  columns,
  rows,
  shade = true,
  addition = false,
}: {
  label: string;
  columns: (TableColumn & { saysName?: boolean })[];
  rows: { key: string; cells: ReactNode[] }[];
  /** The shade at an edge a wide table continues past (`Table`). */
  shade?: boolean;
  /** The names over the values are an addition to the screen's artboard (`data-v2-addition`). */
  addition?: boolean;
}) {
  return (
    <div className={styles.stacked}>
      <Table
        label={label}
        shade={shade}
        rowHeader
        roles
        className={shared.rowHeaded}
        columns={columns}
        rows={rows.map((r) => ({
          key: r.key,
          cells: r.cells.map((cell, i) =>
            i === 0 || columns[i]!.saysName ? (
              cell
            ) : (
              <>
                <span
                  className={styles.cellName}
                  aria-hidden="true"
                  data-v2-addition={addition ? '' : undefined}
                >
                  {columns[i]!.header}
                </span>
                {cell}
              </>
            ),
          ),
        }))}
      />
    </div>
  );
}
