import { Fragment } from 'react';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { StatusPill } from '../../StatusPill';
import { TODAY_COPY as COPY } from '../../../../lib/v2/copy/agency-today';
import type { TodayView } from '../../../../lib/v2/view/agency-today';
import { AccountFrame } from '../account/AccountFrame';
import shared from '../account/AccountScreen.module.css';
import { CardHead } from '../account/parts';
import { HeadlineCard } from '../dashboard-pro/ProDashboardScreen';
import board from './BoardTable.module.css';
import { LookButton } from './LookButton';
import { RowButton } from './RowButton';
import { StackedTable } from './StackedTable';

/**
 * The Today board (issue #647, V2_AGENCY_TODAY): what needs the agency now, then every
 * client site in one table, urgent first and unchanged last.
 */
export function TodayBoard({ data }: { data: TodayView }) {
  const { headline, table, everyClient } = data;
  const C = COPY.columns;
  return (
    <AccountFrame shell={data.shell} title={COPY.page}>
      {/* The lead may say "blocked": the verdicts it rests on go with it (FACTS I2). */}
      <div data-v2-verdicts={data.verdicts.join(' ')}>
        <HeadlineCard h={headline} />
      </div>
      <Card as="section" className={shared.panel}>
        <CardHead title={table.title} sub={<span className={board.sub}>{table.summary}</span>}>
          {/* With no client the headline's own button goes there. */}
          {table.rows.length ? (
            <Button href={everyClient.href} variant="quiet">
              {everyClient.label}
            </Button>
          ) : null}
        </CardHead>
        {table.rows.length ? (
          <StackedTable
            label={COPY.tableLabel}
            columns={[
              { header: C.site },
              { header: C.result },
              { header: C.what },
              { header: C.since },
              { header: C.told },
              { header: C.action, numeric: true, saysName: true },
            ]}
            rows={table.rows.map((r) => ({
              key: r.key,
              cells: [
                <span key="h" className={`${board.host} ${board.keep}`}>
                  {r.host}
                </span>,
                <StatusPill key="r" state={r.result.state}>
                  {r.result.label}
                </StatusPill>,
                <span key="w" className={board.text} data-v2-verdicts={r.verdicts.join(' ')}>
                  {r.what}
                </span>,
                // A narrow column breaks between the day and its time, never inside either.
                <Fragment key="s">
                  {r.since.split(', ').map((part, i) => (
                    <Fragment key={part}>
                      {i > 0 ? ', ' : null}
                      <span className={board.keep}>{part}</span>
                    </Fragment>
                  ))}
                </Fragment>,
                <span key="t" className={board.short}>
                  {r.told}
                </span>,
                r.look ? (
                  <LookButton key="a" siteId={r.look.siteId} context={`for ${r.host}`}>
                    {r.action ? <RowButton {...r.action} context={`for ${r.host}`} /> : null}
                  </LookButton>
                ) : (
                  r.action && (
                    <span key="a" className={board.keep}>
                      <RowButton {...r.action} context={`for ${r.host}`} />
                    </span>
                  )
                ),
              ],
            }))}
          />
        ) : null}
      </Card>
      <p className={board.note}>{COPY.foot}</p>
    </AccountFrame>
  );
}
