import { Button } from '../../Button';
import { Card } from '../../Card';
import { StatusPill } from '../../StatusPill';
import { VisuallyHidden } from '../../VisuallyHidden';
import { INCIDENTS_TABLES } from '../../../../lib/v2/copy/incidents';
import type { Notice } from '../../../../lib/v2/copy/settings-notices';
import type { AlertsTabView, HeadView } from '../../../../lib/v2/view/incidents';
import { AccountFrame } from '../account/AccountFrame';
import shared from '../account/AccountScreen.module.css';
import { HeadlineCard } from '../dashboard-pro/ProDashboardScreen';
import { SegmentTabs } from '../segment/SegmentTabs';
import { NoticeLine } from '../settings/NoticeLine';
import { PillNote, StackedTable, TestAlert, UnsavedControls } from './AlertParts';
import { AlertRulesTab } from './AlertRulesTab';
import { SentLogTab } from './SentLogTab';
import styles from './Incidents.module.css';

/** The head as the dashboard's headline card draws it. */
export const headCard = (h: HeadView, situation: string) => ({
  situation,
  meta: h.meta,
  title: h.title,
  lead: h.lead,
  actions: h.primary ? [{ ...h.primary, primary: true }] : [],
  evidence: null,
});

/** A masked address, without the comma or full stop after it. */
const MASKED_ADDRESS = /([^\s@/…]?…@[^\s@/…]*[^\s@/….,])/u;

/** The Rules tab's title with each masked address kept on one line; its text is unchanged. */
const wholeAddresses = (title: string) =>
  title.split(MASKED_ADDRESS).map((part, i) =>
    // `split` puts what the pattern matched at the odd places.
    i % 2 ? (
      <span key={i} className={styles.address}>
        {part}
      </span>
    ) : (
      part
    ),
  );

function IncidentsTab({ data }: { data: Extract<AlertsTabView, { tab: 'incidents' }> }) {
  const T = INCIDENTS_TABLES.incidents;
  return (
    <Card as="section" className={shared.panel} aria-label={T.label}>
      {data.rows.length ? (
        <StackedTable
          wide
          label={T.label}
          columns={T.columns}
          rowHeader={2}
          numeric={5}
          rows={data.rows.map((r) => ({
            key: r.key,
            cells: [
              r.opened,
              <StatusPill key="l" state={r.level.state}>
                {r.level.label}
              </StatusPill>,
              <span
                key="w"
                className={styles.stack}
                data-v2-verdicts={r.verdicts.join(' ') || undefined}
              >
                <b className={styles.host}>{r.host}</b>
                <span>{r.what}</span>
                <a className={styles.lnk} href={r.open.href}>
                  {r.open.label}
                  <VisuallyHidden>{`: ${r.host}, ${r.what}`}</VisuallyHidden>
                </a>
              </span>,
              <PillNote key="s" pill={r.state} note={r.stateNote} />,
              r.told,
              r.lasted,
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

/**
 * Alerts with the monitoring UI on (issue #646): the tabs, the open tab's headline card, and its
 * table. The headline's button is the page's one orange element.
 */
export function AlertsTabs({
  data,
  notice = null,
}: {
  data: AlertsTabView;
  notice?: Notice | null;
}) {
  return (
    <AccountFrame
      shell={data.shell}
      actions={data.test ? <TestAlert test={data.test} /> : undefined}
    >
      <SegmentTabs tabs={data.tabs} />
      <NoticeLine notice={notice} />
      {/* The head's verdicts vouch a "blocked" in its lead (FACTS I2). */}
      <div data-v2-verdicts={data.head.verdicts.join(' ') || undefined}>
        <HeadlineCard
          h={headCard(data.head, `alerts-${data.tab}`)}
          title={data.tab === 'rules' ? wholeAddresses(data.head.title) : undefined}
        >
          {data.tab === 'incidents' && data.take ? (
            <UnsavedControls controls={[data.take]} />
          ) : data.tab === 'incidents' && data.answer ? (
            <Button href={data.answer.href}>{data.answer.label}</Button>
          ) : null}
        </HeadlineCard>
      </div>
      {data.tab === 'rules' ? (
        <AlertRulesTab data={data} />
      ) : data.tab === 'sent' ? (
        <SentLogTab data={data} />
      ) : (
        <IncidentsTab data={data} />
      )}
    </AccountFrame>
  );
}
