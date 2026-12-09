import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { Table, type TableColumn } from '../../Table';
import { PRO_DASHBOARD_COPY as COPY } from '../../../../lib/v2/copy/dashboard-pro';
import type { HeadlineAction, ProDashboardView } from '../../../../lib/v2/view/dashboard-pro';
import { AccountFrame } from '../account/AccountFrame';
import { CardHead, GradeText } from '../account/parts';
import { Notice, type NoticeView } from '../account/Notice';
import { PostForm } from '../account/PostForm';
import shared from '../account/AccountScreen.module.css';
import styles from './ProDashboardScreen.module.css';

type Props = { data: ProDashboardView };

/** The sites table's columns, as v2-dashboard-pro.html heads them. */
const SITE_COLUMNS: TableColumn[] = [
  { header: 'Site', mono: true },
  { header: 'Technical SEO' },
  { header: 'AI readability' },
  { header: 'This week' },
  { header: 'Next check', numeric: true, mono: true, muted: true },
];

/** A headline action: the primary one a button, the rest quiet links; the billing portal a form post. */
function Act({ a }: { a: HeadlineAction }) {
  const variant = a.primary ? 'primary' : 'quiet';
  if (a.post) {
    return (
      <PostForm action={a.href}>
        <Button type="submit" variant={variant}>
          {a.label}
        </Button>
      </PostForm>
    );
  }
  return (
    <Button href={a.href} variant={variant}>
      {a.label}
    </Button>
  );
}

function Headline({ data }: Props) {
  const h = data.headline;
  return (
    <section
      className={h.evidence ? styles.hl : `${styles.hl} ${styles.solo}`}
      data-v2-situation={h.situation}
    >
      <div className={styles.hlL}>
        <p className={styles.eyebrow}>{h.meta}</p>
        <Heading level={1} size="m" className={styles.h1}>
          {h.title}
        </Heading>
        <p className={styles.lead}>{h.lead}</p>
        {h.actions.length ? (
          <div className={styles.do}>
            {h.actions.map((a) => (
              <Act key={a.label} a={a} />
            ))}
          </div>
        ) : null}
      </div>
      {h.evidence ? (
        <div className={styles.ev}>
          <h2 className={styles.evTitle}>{h.evidence.title}</h2>
          {h.evidence.rows.map((r) => (
            <div key={r.label} className={styles.evr}>
              <b>{r.label}</b>
              <span className={styles.v}>{r.value}</span>
              {r.note ? <span className={styles.sub}>{r.note}</span> : null}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function Sites({ data }: Props) {
  const { sites } = data;
  return (
    <Card as="section" className={shared.panel}>
      <CardHead title={COPY.plan.sites} sub={sites.line} />
      <Table
        shade
        label="Watched sites"
        rowHeader
        roles
        className={styles.sitesTable}
        columns={SITE_COLUMNS}
        rows={sites.rows.map((r) => ({
          key: r.key,
          cells: [
            <span key="h" className={styles.siteCell}>
              <a href={r.href}>{r.host}</a>
              <span className={styles.sched}>{r.schedule}</span>
            </span>,
            <GradeText key="s" grade={r.seo} />,
            <GradeText key="a" grade={r.ai} />,
            <span key="w">{r.week}</span>,
            <span key="n">{r.next ?? '—'}</span>,
          ],
        }))}
      />
    </Card>
  );
}

function Changes({ changes }: { changes: NonNullable<ProDashboardView['changes']> }) {
  return (
    <Card as="section" className={shared.panel}>
      <CardHead title={COPY.changes.title} sub={changes.note} />
      {changes.rows.map((r) => (
        <div key={r.key} className={styles.chg}>
          <div>
            <b>{r.title}</b>
            {r.line ? <div className={styles.sub}>{r.line}</div> : null}
          </div>
          <a className={styles.lnk} href={r.link.href}>
            {r.link.label}
          </a>
        </div>
      ))}
    </Card>
  );
}

function PlanUse({ data }: Props) {
  return (
    <Card as="section" className={shared.panel} aria-label="Plan use">
      <div className={styles.use}>
        {data.planUse.map((r) => (
          <div key={r.key}>
            <span className={styles.k}>{r.label}</span>
            <span className={styles.uv}>{r.value}</span>
            {r.meter ? (
              <span
                className={
                  r.meter.used >= r.meter.limit ? `${styles.meter} ${styles.full}` : styles.meter
                }
                aria-hidden="true"
              >
                <i style={{ width: `${Math.min(100, (100 * r.meter.used) / r.meter.limit)}%` }} />
              </span>
            ) : null}
            {r.note ? <span className={styles.k}>{r.note}</span> : null}
          </div>
        ))}
      </div>
    </Card>
  );
}

/** The add-site card: hidden until an `#add-site` link opens it (CSS :target, no script). */
function AddSite({ add }: { add: NonNullable<ProDashboardView['addSite']> }) {
  return (
    <Card
      as="section"
      id="add-site"
      className={`${shared.panel} ${styles.addSite}`}
      aria-labelledby="add-h"
    >
      <div className={styles.addHead}>
        <h2 id="add-h" className={styles.addTitle}>
          {add.title}
        </h2>
        <span className={styles.k}>{add.meta}</span>
      </div>
      <PostForm action={add.action} className={styles.addForm}>
        <label className={styles.fld}>
          {add.label}
          <input
            className={styles.inp}
            type="text"
            name="url"
            inputMode="url"
            autoComplete="url"
            placeholder={add.placeholder}
            required
          />
        </label>
        <p className={styles.k}>{add.hint}</p>
        <div className={styles.do}>
          <Button type="submit" variant="primary">
            {add.submit}
          </Button>
        </div>
      </PostForm>
    </Card>
  );
}

/** The Pro dashboard (Final-Dashboard-Pro): the headline, the sites, this week's changes, plan use. */
export function ProDashboardScreen({
  data,
  notice,
}: Props & {
  /** A refused form's notice (the add-site form at the limit), on a live page. */
  notice?: NoticeView | null;
}) {
  return (
    <AccountFrame shell={data.shell}>
      <Notice notice={notice} />
      <Headline data={data} />
      <Sites data={data} />
      {data.changes ? <Changes changes={data.changes} /> : null}
      <PlanUse data={data} />
      {data.addSite ? <AddSite add={data.addSite} /> : null}
    </AccountFrame>
  );
}
