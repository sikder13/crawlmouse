import { Button } from '../../Button';
import { Card } from '../../Card';
import { Select } from '../../Select';
import { Table } from '../../Table';
import { VisuallyHidden } from '../../VisuallyHidden';
import { REPORTS_COPY } from '../../../../lib/v2/copy/reports';
import { PRO_REPORTS_COPY as COPY } from '../../../../lib/v2/copy/reports-pro';
import { MAKE_ANCHOR } from '../../../../lib/v2/view/reports';
import type { ProReportsView } from '../../../../lib/v2/view/reports-pro';
import { AccountFrame } from '../account/AccountFrame';
import { ActionControl } from '../account/ActionControl';
import { CardHead } from '../account/parts';
import { HeadlineCard } from '../dashboard-pro/ProDashboardScreen';
import { CopyText } from '../segment/CopyText';
import shared from '../account/AccountScreen.module.css';
import live from '../reports/ReportsScreen.module.css';
import styles from './ReportsProScreen.module.css';

const C = REPORTS_COPY.columns;

/**
 * The Pro Reports page, in the design's order: the headline, the reports made, proof cards, public
 * links, then making a report. Every control is the live page's own action, from `reportsView`.
 */
export function ReportsProScreen({
  data,
  notice = null,
}: {
  data: ProReportsView;
  notice?: { text: string } | null;
}) {
  const { make, made, proofs, publicLinks } = data;
  return (
    <AccountFrame shell={data.shell}>
      {notice ? (
        <p className={shared.note} role="status">
          {notice.text}
        </p>
      ) : null}

      {data.headline ? <HeadlineCard h={data.headline} /> : null}

      <Card as="section" className={shared.panel} aria-label={made.title}>
        <CardHead title={made.title} sub={made.sub} />
        {made.rows.length ? (
          <Table
            shade
            label={REPORTS_COPY.table.made}
            rowHeader
            className={shared.rowHeaded}
            columns={[
              { header: C.type },
              { header: C.made },
              { header: C.covers },
              { header: <VisuallyHidden>{C.actions}</VisuallyHidden>, numeric: true },
            ]}
            rows={made.rows.map((r) => ({
              key: r.key,
              cells: [
                <span key="t">
                  {r.type} <span className={live.muted}>{r.site}</span>
                </span>,
                <span key="m" className={live.nowrap}>
                  {r.made}
                </span>,
                <span key="c" className={live.muted}>
                  {r.covers}
                </span>,
                <div key="a" className={live.rowEnd}>
                  {r.state ? <span className={live.muted}>{r.state}</span> : null}
                  {r.linkUntil ? <span className={live.muted}>{r.linkUntil}</span> : null}
                  {r.actions.length ? (
                    <div className={live.rowActions}>
                      {r.actions.map((a) => (
                        <ActionControl key={a.label} action={a} variant="quiet" />
                      ))}
                    </div>
                  ) : null}
                  {r.madeLink ? (
                    <p className={live.madeLink}>
                      <span>{r.madeLink.label}</span>{' '}
                      <code className="ph-no-capture" data-ph-mask="">
                        {r.madeLink.url}
                      </code>{' '}
                      <CopyText text={r.madeLink.url} size="sm">
                        {REPORTS_COPY.copyLink}
                      </CopyText>
                    </p>
                  ) : null}
                </div>,
              ],
            }))}
          />
        ) : made.empty ? (
          <p className={live.empty}>
            {made.empty.text}
            {made.empty.action ? (
              <>
                {' '}
                <a href={made.empty.action.href} className={live.inlineLink}>
                  {made.empty.action.label}
                </a>
              </>
            ) : null}
          </p>
        ) : null}
        <div className={shared.foot}>{made.foot}</div>
      </Card>

      {proofs.length ? (
        <Card as="section" className={shared.panel} aria-label={COPY.proofs.title}>
          <CardHead title={COPY.proofs.title} sub={COPY.proofs.count(proofs.length)} />
          <div className={styles.proofs}>
            {proofs.map((p) => (
              <div key={p.key} className={styles.proof}>
                <div>
                  <div className={styles.proofHead}>{p.heading}</div>
                  <div className={styles.proofLine}>{p.line}</div>
                  <Button href={p.href} variant="quiet" size="sm">
                    {COPY.proofs.open}
                  </Button>
                </div>
                {p.before ? (
                  <div>
                    <div className={styles.label}>{p.before.label}</div>
                    <div className={styles.value}>{p.before.value}</div>
                  </div>
                ) : (
                  <div />
                )}
                <div>
                  <div className={styles.label}>{p.after.label}</div>
                  <div className={styles.value}>{p.after.value}</div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {publicLinks.length ? (
        <Card as="section" className={shared.panel} aria-label={COPY.publicLinks.title}>
          <CardHead title={COPY.publicLinks.title} sub={COPY.publicLinks.note}>
            <Button href="/dashboard" variant="quiet" size="sm">
              {COPY.publicLinks.goSites}
            </Button>
          </CardHead>
          <div className={styles.links}>
            {publicLinks.map((l) => (
              <div key={l.key} className={styles.link}>
                <div>
                  <div className={styles.url}>{l.url}</div>
                  <div className={styles.label}>{l.line}</div>
                </div>
                <div className={styles.linkActions}>
                  <CopyText text={`https://${l.url}`} size="sm">
                    {COPY.publicLinks.copy}
                  </CopyText>
                  <Button href={l.href} variant="quiet" size="sm">
                    {COPY.publicLinks.open}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      <Card as="section" id={MAKE_ANCHOR} className={shared.panel} aria-label={make.title}>
        <CardHead title={make.title} sub={make.sub}>
          {make.sites.length > 1 ? (
            <form method="get" action={make.pick.href} className={live.pick}>
              <Select
                id="report-site"
                label={make.pick.label}
                hideLabel
                name="site"
                options={make.sites}
                defaultValue={make.selected}
              />
              <Button type="submit" variant="quiet" size="sm">
                {make.pick.show}
              </Button>
            </form>
          ) : null}
        </CardHead>
        {make.gate ? <p className={live.gate}>{make.gate}</p> : null}
        <div className={live.options}>
          {[
            { o: make.pdf, actions: make.pdf.action ? [make.pdf.action] : [] },
            { o: make.compare, actions: make.compare.action ? [make.compare.action] : [] },
            { o: make.raw, actions: make.raw.actions },
          ].map(({ o, actions }) => (
            <div key={o.title} className={live.option}>
              <div>
                <div className={live.optionTitle}>{o.title}</div>
                <div className={live.optionText}>{o.text}</div>
              </div>
              {actions.length ? (
                <div className={live.buttons}>
                  {actions.map((a) => (
                    // Plain, as drawn: the headline holds the page's one accent (rule 3). The action's own
                    // `primary` would override the variant, so it is cleared here.
                    <ActionControl
                      key={a.label}
                      action={{ ...a, primary: false }}
                      variant="quiet"
                    />
                  ))}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </Card>
    </AccountFrame>
  );
}
