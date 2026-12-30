import { Button } from '../../Button';
import { Card } from '../../Card';
import { PROOF_LIST_COPY as COPY } from '../../../../lib/v2/copy/proof-reports';
import type { ProofListView } from '../../../../lib/v2/view/proof-reports';
import { AccountFrame } from '../account/AccountFrame';
import shared from '../account/AccountScreen.module.css';
import { CardHead } from '../account/parts';
import board from '../agency/BoardTable.module.css';
import { RowButton } from '../agency/RowButton';
import { StackedTable } from '../agency/StackedTable';
import { HeadlineCard } from '../dashboard-pro/ProDashboardScreen';

/**
 * The reports list (issue #647, V2_PROOF_REPORTS_V1): each report's site, period and day made. A row
 * offers only what it has: a control that would do nothing is not drawn.
 */
export function ProofListScreen({ data }: { data: ProofListView }) {
  const C = COPY.columns;
  return (
    <AccountFrame shell={data.shell}>
      <HeadlineCard h={data.headline} />
      <Card as="section" className={shared.panel}>
        <CardHead
          title={COPY.table}
          sub={data.rows.length ? null : <span className={board.sub}>{COPY.none.table}</span>}
        >
          <Button href={data.every.href} variant="quiet">
            {data.every.label}
          </Button>
        </CardHead>
        {data.rows.length ? (
          <StackedTable
            label={COPY.table}
            columns={[
              { header: C.report },
              { header: C.site },
              { header: C.period },
              { header: C.made },
              { header: C.open, numeric: true, saysName: true },
            ]}
            rows={data.rows.map((r) => ({
              key: r.key,
              cells: [
                <span key="r" className={board.keep}>
                  {r.report}
                </span>,
                <span key="h" className={`${board.host} ${board.keep}`}>
                  {r.host}
                </span>,
                <span key="p" className={board.keep}>
                  {r.period}
                </span>,
                <span key="m" className={board.keep}>
                  {r.made}
                </span>,
                <span key="a" className={board.controls}>
                  {r.open ? (
                    <RowButton label={COPY.open} href={r.open} context={r.context} />
                  ) : null}
                  {r.pdf ? (
                    <RowButton label={COPY.pdf} href={r.pdf} context={`of ${r.context}`} />
                  ) : null}
                </span>,
              ],
            }))}
          />
        ) : null}
      </Card>
      <p className={board.note}>{COPY.foot}</p>
    </AccountFrame>
  );
}
