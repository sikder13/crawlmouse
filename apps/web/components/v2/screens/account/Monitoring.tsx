import type { ReactNode } from 'react';
import { Card } from '../../Card';
import { StatusPill } from '../../StatusPill';
import { Table, type TableColumn } from '../../Table';
import { MONITORING_COPY as COPY } from '../../../../lib/v2/copy/monitoring';
import type { MonitoringCell, MonitoringView } from '../../../../lib/v2/view/monitoring';
import { CardHead } from './parts';
import shared from './AccountScreen.module.css';
import styles from './Monitoring.module.css';

/** A value with its pills and note; "Not known" where no record holds the value. */
function Value({
  cell,
  empty = COPY.notKnown,
  pills = [],
}: {
  cell: MonitoringCell;
  empty?: string;
  pills?: MonitoringView['alert']['pills'];
}) {
  return (
    <span className={styles.value}>
      <span className={cell.value === null ? shared.muted : undefined}>{cell.value ?? empty}</span>
      {pills.map((p) => (
        <StatusPill key={p.label} state={p.state}>
          {p.label}
        </StatusPill>
      ))}
      {cell.note ? <span className={styles.note}>{cell.note}</span> : null}
    </span>
  );
}

/** The five readings, in one order for the table and the list. */
const READINGS: { key: string; label: string; of: (m: MonitoringView) => ReactNode }[] = [
  { key: 'success', label: COPY.success, of: (m) => <Value cell={m.success} /> },
  {
    key: 'attempt',
    label: COPY.attempt,
    of: (m) => <Value cell={m.attempt} pills={m.attempt.pill ? [m.attempt.pill] : []} />,
  },
  { key: 'next', label: COPY.next, of: (m) => <Value cell={m.next} /> },
  {
    key: 'alert',
    label: COPY.alert,
    of: (m) => (
      <Value
        cell={m.alert}
        empty={m.alert.none ? COPY.noAlert : COPY.notKnown}
        pills={m.alert.pills}
      />
    ),
  },
  { key: 'pages', label: COPY.pages, of: (m) => <Value cell={m.pages} /> },
];

const COLUMNS: TableColumn[] = [
  { header: COPY.site, mono: true },
  ...READINGS.map((r) => ({ header: r.label, numeric: r.key === 'pages' })),
];

/**
 * Every site's monitoring status, on the dashboard (issue #525). The host is named, not linked: the
 * Sites table links each site, and a second link would repeat its name.
 */
export function MonitoringTable({ sites }: { sites: readonly MonitoringView[] }) {
  if (!sites.length) return null;
  return (
    <Card as="section" className={shared.panel} data-v2-addition="" data-v2-monitoring="">
      <CardHead title={COPY.title} />
      <Table
        shade
        label={COPY.title}
        rowHeader
        // A phone lays each row out as a grid: the roles keep the column names read.
        roles
        className={styles.table}
        columns={COLUMNS}
        rows={sites.map((m) => ({
          key: m.key,
          cells: [
            <span key="h" className={shared.breakAnywhere}>
              {m.host}
            </span>,
            ...READINGS.map((r) => (
              <span key={r.key} className={styles.reading} data-v2-reading={r.key}>
                <span className={styles.cellName} aria-hidden="true">
                  {r.label}
                </span>
                {r.of(m)}
              </span>
            )),
          ],
        }))}
      />
    </Card>
  );
}

/** One site's monitoring status, on its own page (issue #525). */
export function MonitoringCard({ site }: { site: MonitoringView }) {
  return (
    <Card as="section" className={shared.panel} data-v2-addition="" data-v2-monitoring="">
      <CardHead title={COPY.title} />
      <dl className={styles.list} aria-label={COPY.title}>
        {READINGS.map((r) => (
          <div key={r.key} className={styles.row} data-v2-reading={r.key}>
            <dt>{r.label}</dt>
            <dd>{r.of(site)}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
