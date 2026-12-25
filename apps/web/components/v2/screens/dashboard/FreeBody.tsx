import { Card } from '../../Card';
import { StatusPill } from '../../StatusPill';
import { Table, type TableColumn } from '../../Table';
import type { FreeView } from '../../../../lib/v2/view/dashboard-free';
import type { MonitoringView } from '../../../../lib/v2/view/monitoring';
import { ActionControl } from '../account/ActionControl';
import { MonitoringTable } from '../account/Monitoring';
import { CardHead, GradeText } from '../account/parts';
import shared from '../account/AccountScreen.module.css';
import styles from './FreeBody.module.css';

const SITE_COLUMNS: TableColumn[] = [
  { header: 'Site' },
  { header: 'Technical SEO' },
  { header: 'AI readability' },
  { header: 'This week' },
  { header: 'Next check' },
];

/** The headline card: what is true now and what to do, beside the site's facts. */
function Head({ free }: { free: FreeView }) {
  const { head } = free;
  return (
    <Card as="section" className={styles.head} data-v2-free-head="">
      <div className={styles.say}>
        <div className={styles.date}>{head.line}</div>
        <h1 className={styles.title} data-v2-verdicts={head.verdicts.join(' ') || undefined}>
          {head.title}
        </h1>
        {head.body ? <p className={styles.body}>{head.body}</p> : null}
        <div className={styles.actions}>
          {head.actions.map((a) => (
            <ActionControl key={a.label} action={a} size="md" variant="quiet" />
          ))}
        </div>
      </div>
      {/* The title sits outside the list: a <dl> holds only its dt/dd groups (axe definition-list). */}
      <div className={styles.facts}>
        <div className={styles.factsTitle} aria-hidden="true">
          {head.factsTitle}
        </div>
        <dl className={styles.factsList} aria-label={head.factsTitle}>
          {head.facts.map((f) => (
            <div key={f.key} className={styles.fact}>
              <dt>
                <span className={styles.factLabel}>{f.label}</span>
                {f.sub ? <span className={styles.factSub}>{f.sub}</span> : null}
              </dt>
              <dd>{f.grade ? <GradeText grade={f.grade} /> : f.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Card>
  );
}

function Sites({ free }: { free: FreeView }) {
  return (
    <Card as="section" className={shared.panel} data-v2-free-sites="">
      <CardHead title="Sites" size="s">
        <span className={shared.sub}>{free.sitesNote}</span>
      </CardHead>
      <Table
        shade
        label="Watched sites"
        rowHeader
        roles
        className={styles.sites}
        columns={SITE_COLUMNS}
        rows={free.sites.map((r) => ({
          key: r.key,
          cells: [
            <span key="h" className={styles.site}>
              <a href={r.href}>{r.host}</a>
              <span className={styles.siteLine}>{r.line}</span>
            </span>,
            <GradeText key="s" grade={r.seo} />,
            <GradeText key="a" grade={r.ai} withheld={r.aiWithheld} />,
            r.paused ? (
              <StatusPill key="c" state="neutral">
                Paused on Free
              </StatusPill>
            ) : r.since.pills.length ? (
              // The verdicts behind a "blocked" pill, as the paid table carries them (FACTS I2).
              <span key="c" className={shared.pills} data-v2-verdicts={r.since.verdicts.join(' ')}>
                {r.since.pills.map((p) => (
                  <StatusPill key={p.label} state={p.state}>
                    {p.label}
                  </StatusPill>
                ))}
              </span>
            ) : (
              <span key="c" className={shared.muted}>
                {r.sinceLabel}
              </span>
            ),
            <span key="n" className={r.paused ? shared.muted : undefined}>
              {r.next}
            </span>,
          ],
        }))}
      />
    </Card>
  );
}

function Fixes({ fixes }: { fixes: NonNullable<FreeView['fixes']> }) {
  return (
    <Card as="section" className={shared.panel} data-v2-free-fixes="">
      <CardHead title={fixes.title} sub={fixes.line} size="s" />
      <ul className={styles.fixes}>
        {fixes.rows.map((r) => (
          <li key={r.key} className={styles.fix} data-v2-free-fix="">
            <div>
              <div className={styles.fixTitle}>
                {r.name} · {r.title}
                {r.start ? <span className={styles.start}>Start here</span> : null}
              </div>
              {r.effort ? <div className={styles.fixSub}>{r.effort}</div> : null}
            </div>
            {r.open ? (
              <ActionControl action={r.open} variant="quiet" />
            ) : (
              <span className={styles.proTag} data-v2-pro-tag="">
                Pro
              </span>
            )}
          </li>
        ))}
      </ul>
      {fixes.foot ? <p className={styles.foot}>{fixes.foot}</p> : null}
    </Card>
  );
}

function Pro({ pro }: { pro: FreeView['pro'] }) {
  return (
    <Card as="section" className={shared.panel} data-v2-free-pro="">
      <CardHead title={pro.title} sub={pro.line} size="s">
        <ActionControl action={pro.action} size="md" />
        {pro.buy ? <ActionControl action={pro.buy} size="md" /> : null}
      </CardHead>
      <dl className={styles.proRows}>
        {pro.rows.map((r) => (
          <div key={r.key} className={styles.proRow}>
            <dt>{r.label}</dt>
            <dd>{r.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function Limits({ limits }: { limits: FreeView['limits'] }) {
  return (
    <Card as="section" className={styles.limits} aria-label="What Free allows">
      {limits.map((l) => (
        <div key={l.key} className={styles.limit} data-v2-free-limit="">
          <div className={styles.limitLabel}>{l.label}</div>
          <div className={styles.limitValue}>{l.value}</div>
          <div className={styles.limitNote}>{l.note}</div>
        </div>
      ))}
    </Card>
  );
}

/** The dashboard on Free (d1 v2-dashboard-free.html), in place of the paid body. */
export function FreeBody({
  free,
  monitoring,
}: {
  free: FreeView;
  monitoring: readonly MonitoringView[];
}) {
  return (
    <div className={styles.free} data-v2-free="">
      <Head free={free} />
      <Sites free={free} />
      <MonitoringTable sites={monitoring} titleSize="s" />
      {free.fixes ? <Fixes fixes={free.fixes} /> : null}
      <Pro pro={free.pro} />
      <Limits limits={free.limits} />
    </div>
  );
}
