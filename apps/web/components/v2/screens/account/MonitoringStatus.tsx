'use client';

import { MONITORING_STATUS_COPY as COPY } from '../../../../lib/v2/copy/monitoring-status';
import type { MonitoringStatusView } from '../../../../lib/v2/view/monitoring-status';
import { Card } from '../../Card';
import { StatusLine } from '../../shared/StatusPill';
import { Table } from '../../Table';
import { ManualLookButton, ManualLookControl } from '../timeline/ManualLookButton';
import shared from './AccountScreen.module.css';
import { useLive } from './LiveActions';
import { CardHead } from './parts';
import styles from './MonitoringStatus.module.css';

/** One site's line, its way on "Check now" where today was not checked. A preview's does nothing. */
function Line({ status }: { status: MonitoringStatusView }) {
  const live = useLive();
  const { siteId, line, checkNow } = status;
  if (!checkNow) return <StatusLine data={line} />;
  return (
    <StatusLine
      data={line}
      control={
        <div className={styles.check}>
          {live ? (
            <ManualLookButton key={siteId} siteId={siteId} looks={checkNow} />
          ) : (
            <ManualLookControl />
          )}
        </div>
      }
    />
  );
}

/** The site page's monitoring status (issue #696): today in one sentence, and the way on. */
export function MonitoringStatus({ status }: { status: MonitoringStatusView }) {
  return (
    <div data-v2-monitoring-status="">
      <Line status={status} />
    </div>
  );
}

/** The dashboard's: the same line for each watched site, a row a site. */
export function MonitoringStatuses({ statuses }: { statuses: readonly MonitoringStatusView[] }) {
  return (
    <Card as="section" className={shared.panel} data-v2-monitoring-status="">
      <CardHead title={COPY.title} />
      <Table
        label={COPY.title}
        headersHidden
        rowHeader
        // A phone stacks each row: the roles keep it read as a table.
        roles
        className={styles.sites}
        columns={[{ header: COPY.columns.site, mono: true }, { header: COPY.columns.today }]}
        rows={statuses.map((s) => ({
          key: s.siteId,
          cells: [s.host, <Line key="l" status={s} />],
        }))}
      />
    </Card>
  );
}
