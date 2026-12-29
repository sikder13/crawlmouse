import { Card } from '../../Card';
import { ROUTING_COPY as COPY } from '../../../../lib/v2/copy/client-routing';
import { FIRST_LEFT_ANCHOR, type ClientRoutingView } from '../../../../lib/v2/view/client-routing';
import shared from '../account/AccountScreen.module.css';
import { CardHead } from '../account/parts';
import board from '../agency/BoardTable.module.css';
import { RowButton } from '../agency/RowButton';
import { StackedTable } from '../agency/StackedTable';

/**
 * Where each client's alerts go (issue #647, V2_AGENCY_TODAY). It holds no form: a row's Change or
 * Set up is drawn disabled, and the line under the heading says a route cannot be changed yet.
 */
export function ClientRoutingTable({ table }: { table: ClientRoutingView['table'] }) {
  const C = COPY.columns;
  const value = (v: { text: string; own: boolean }) => (
    <span className={v.own ? board.host : shared.muted}>{v.text}</span>
  );
  return (
    <Card as="section" className={shared.panel}>
      <CardHead
        title={table.title}
        sub={<span className={board.sub}>{table.rows.length ? table.note : COPY.empty}</span>}
      />
      {table.rows.length ? (
        <StackedTable
          label={COPY.title}
          columns={[
            { header: C.site },
            { header: C.slack },
            { header: C.webhook },
            { header: C.contact },
            { header: C.action, numeric: true, saysName: true },
          ]}
          rows={table.rows.map((r) => ({
            key: r.key,
            cells: [
              <span
                key="h"
                id={r.first ? FIRST_LEFT_ANCHOR : undefined}
                className={`${board.host} ${board.keep} ${board.anchor}`}
              >
                {r.host}
              </span>,
              value(r.slack),
              value(r.webhook),
              value(r.contact),
              <span key="a" className={board.keep}>
                <RowButton label={r.action} href={null} context={`the route for ${r.host}`} />
              </span>,
            ],
          }))}
        />
      ) : null}
    </Card>
  );
}
