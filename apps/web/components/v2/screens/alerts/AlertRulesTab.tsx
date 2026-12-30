import { Card } from '../../Card';
import { StatusPill } from '../../StatusPill';
import { INCIDENTS_COPY as COPY, INCIDENTS_TABLES } from '../../../../lib/v2/copy/incidents';
import type { AlertsTabView } from '../../../../lib/v2/view/incidents';
import shared from '../account/AccountScreen.module.css';
import { CardHead } from '../account/parts';
import { ComingMark } from '../agencies/Capability';
import { StackedTable } from './AlertParts';
import styles from './Incidents.module.css';

/**
 * The Rules tab: the three levels and Recovered, each with what triggers it, how it is sent and to
 * whom; then what is not built, marked coming and with no control.
 */
export function AlertRulesTab({ data }: { data: Extract<AlertsTabView, { tab: 'rules' }> }) {
  const T = INCIDENTS_TABLES.rules;
  return (
    <>
      <Card as="section" className={shared.panel}>
        <CardHead title={COPY.rulesListTitle} />
        <StackedTable
          label={T.label}
          columns={T.columns}
          rowHeader={0}
          rows={data.rows.map((r) => ({
            key: r.key,
            cells: [
              <StatusPill key="l" state={r.level.state}>
                {r.level.label}
              </StatusPill>,
              r.trigger,
              r.how,
              r.who,
            ],
          }))}
        />
      </Card>
      <Card as="section" className={shared.panel}>
        <CardHead title={COPY.comingTitle} />
        <ul className={styles.coming}>
          {data.coming.map((c) => (
            <li key={c.label}>
              <span>{c.label}</span>
              <ComingMark label={c.mark} />
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
