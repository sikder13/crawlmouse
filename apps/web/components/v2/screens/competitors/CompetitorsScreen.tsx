import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { Table } from '../../Table';
import { COMPETITORS_COPY as COPY } from '../../../../lib/v2/copy/competitors';
import type {
  CompetitorSiteView,
  CompetitorsView,
  NamedCompetitorView,
} from '../../../../lib/v2/view/competitors';
import { AccountFrame } from '../account/AccountFrame';
import { ActionControl } from '../account/ActionControl';
import { CardHead } from '../account/parts';
import shared from '../account/AccountScreen.module.css';
import styles from './CompetitorsScreen.module.css';

/** One named competitor: the site beside it, measure by measure, or why there is no comparison. */
function Against({ site, c }: { site: string; c: NamedCompetitorView }) {
  return (
    <section className={styles.against} data-v2-competitor={c.host}>
      <div className={styles.head}>
        <Heading level={3} size="s" className={styles.host}>
          {c.host}
        </Heading>
        {c.comparison?.verdict ? <p className={styles.text}>{c.comparison.verdict}</p> : null}
        <p className={styles.note}>{c.note}</p>
      </div>
      {c.comparison ? (
        <Table
          shade
          label={`${site} beside ${c.host}`}
          rowHeader
          columns={[
            { header: COPY.measure },
            { header: site, numeric: true },
            { header: c.host, numeric: true },
          ]}
          rows={c.comparison.rows.map((r) => ({
            key: r.measure,
            cells: [
              r.measure,
              r.own,
              <span key="t" className={r.pro ? shared.muted : undefined}>
                {r.theirs}
              </span>,
            ],
          }))}
        />
      ) : null}
    </section>
  );
}

function SiteCard({ s }: { s: CompetitorSiteView }) {
  return (
    <Card as="section" className={`${shared.panel} ${shared.rowHeaded}`}>
      <CardHead title={s.host} sub={s.sub}>
        {s.action ? <ActionControl action={s.action} /> : null}
      </CardHead>
      {s.empty ? <p className={styles.empty}>{s.empty}</p> : null}
      {s.named.map((c) => (
        <Against key={c.host} site={s.host} c={c} />
      ))}
    </Card>
  );
}

/**
 * The Competitors page (issue #500): a card per site with the competitors named for it, each beside
 * the site as the stored comparison has them, or where to add one. Its one orange element is adding
 * a competitor to the first site that has none.
 */
export function CompetitorsScreen({ data }: { data: CompetitorsView }) {
  return (
    // The agency rail has no Competitors entry, so the top bar's title is given.
    <AccountFrame shell={data.shell} title="Competitors">
      <header>
        <Heading level={1} size="m">
          {data.title}
        </Heading>
        <div className={shared.line}>{data.line}</div>
      </header>
      {data.sites.map((s) => (
        <SiteCard key={s.key} s={s} />
      ))}
    </AccountFrame>
  );
}
