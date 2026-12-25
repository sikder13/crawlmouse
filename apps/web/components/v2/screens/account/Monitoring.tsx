import { Fragment, type ReactNode } from 'react';
import { Card } from '../../Card';
import { StatusPill } from '../../StatusPill';
import { Table, type TableColumn } from '../../Table';
import { VisuallyHidden } from '../../VisuallyHidden';
import { MONITORING_COPY as COPY } from '../../../../lib/v2/copy/monitoring';
import { hostSegments } from '../../../../lib/v2/host-breaks';
import type { MonitoringCell, MonitoringView } from '../../../../lib/v2/view/monitoring';
import { DrawnName } from './DrawnName';
import { CardHead, type CardTitleSize } from './parts';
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

/**
 * A column's name, drawn, or read where the stacked table draws no header row: one of the two is
 * announced at a time. The screen-reader mark is on the second alone, so the layout checks, which
 * pass over marked text, still measure the header wherever it is drawn.
 */
function ColumnName({ children }: { children: string }) {
  return (
    <>
      <DrawnName>{children}</DrawnName>
      <span className={styles.readName}>
        <VisuallyHidden>{children}</VisuallyHidden>
      </span>
    </>
  );
}

/**
 * The table's columns, built when it renders. Elements built while the module loads would run on
 * import, before a preview page can answer 404 in production.
 */
const columns = (): TableColumn[] => [
  { header: <ColumnName>{COPY.site}</ColumnName>, mono: true },
  ...READINGS.map((r) => ({
    header: <ColumnName>{r.label}</ColumnName>,
    numeric: r.key === 'pages',
  })),
];

/** A site's name: it wraps after a dot or a hyphen, and inside a segment only when that is too wide. */
function Host({ host }: { host: string }) {
  return (
    <span className={shared.breakAnywhere}>
      {hostSegments(host).map((segment, i) => (
        <Fragment key={i}>
          {i > 0 ? <wbr /> : null}
          {segment}
        </Fragment>
      ))}
    </span>
  );
}

/**
 * Every site's monitoring status, on the dashboard (issue #525). The host is named, not linked: the
 * Sites table links each site, and a second link would repeat its name.
 */
export function MonitoringTable({
  sites,
  titleSize,
}: {
  sites: readonly MonitoringView[];
  /** The size of the other card titles on the page. */
  titleSize?: CardTitleSize;
}) {
  if (!sites.length) return null;
  return (
    <Card as="section" className={shared.panel} data-v2-addition="" data-v2-monitoring="">
      <CardHead title={COPY.title} size={titleSize} />
      <Table
        shade
        label={COPY.title}
        rowHeader
        // A phone lays each row out as a grid: the roles keep the column names read.
        roles
        className={styles.table}
        columns={columns()}
        rows={sites.map((m) => ({
          key: m.key,
          cells: [
            <Host key="h" host={m.host} />,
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
