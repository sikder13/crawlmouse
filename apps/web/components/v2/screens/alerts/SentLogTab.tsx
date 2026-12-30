import { Card } from '../../Card';
import { INCIDENTS_COPY as COPY, INCIDENTS_TABLES } from '../../../../lib/v2/copy/incidents';
import type { AlertsTabView } from '../../../../lib/v2/view/incidents';
import shared from '../account/AccountScreen.module.css';
import { CardHead } from '../account/parts';
import { PillNote, StackedTable } from './AlertParts';
import styles from './Incidents.module.css';

/** The Sent log tab: each message kept, newest first, with its result. */
export function SentLogTab({ data }: { data: Extract<AlertsTabView, { tab: 'sent' }> }) {
  const T = INCIDENTS_TABLES.sent;
  return (
    <Card as="section" className={shared.panel}>
      <CardHead title={COPY.sentTitle} />
      {data.rows.length ? (
        <StackedTable
          label={T.label}
          columns={T.columns}
          rowHeader={1}
          rows={data.rows.map((r) => ({
            key: r.key,
            cells: [
              r.at,
              <span key="m" data-v2-verdicts={r.verdicts.join(' ') || undefined}>
                {r.message}
              </span>,
              r.to,
              r.by,
              <PillNote key="r" pill={r.result} note={r.resultNote} />,
            ],
          }))}
        />
      ) : (
        <p className={styles.empty}>{data.empty}</p>
      )}
      <div className={styles.foot}>
        <p>{data.foot}</p>
      </div>
    </Card>
  );
}
