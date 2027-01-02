import { Fragment, type ReactNode } from 'react';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { StatusPill } from '../../StatusPill';
import { Table, type TableColumn } from '../../Table';
import { VisuallyHidden } from '../../VisuallyHidden';
import { PRO_DASHBOARD_COPY as COPY } from '../../../../lib/v2/copy/dashboard-pro';
import { hostSegments } from '../../../../lib/v2/host-breaks';
import type { HeadlineAction, ProDashboardView } from '../../../../lib/v2/view/dashboard-pro';
import type { MonitoringStatusView } from '../../../../lib/v2/view/monitoring-status';
import { AccountFrame } from '../account/AccountFrame';
import { ActionControl } from '../account/ActionControl';
import { MonitoringStatuses } from '../account/MonitoringStatus';
import { CardHead, GradeText } from '../account/parts';
import { Notice, type NoticeView } from '../account/Notice';
import { PostForm } from '../account/PostForm';
import { RowMenu } from './RowMenu';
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
  { header: COPY.sites.actionsLabel },
];

/** A site's name, which wraps after a dot or a hyphen and nowhere else (`hostSegments`). */
function SiteName({ name }: { name: string }) {
  return hostSegments(name).map((seg, i) => (
    <Fragment key={i}>
      {i > 0 ? <wbr /> : null}
      {seg}
    </Fragment>
  ));
}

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
      {a.context ? <VisuallyHidden>{` ${a.context}`}</VisuallyHidden> : null}
    </Button>
  );
}

/**
 * The headline card: the dashboard's, and the Reports and Alerts pages', which name their own
 * situations. `children` are controls that are not links, after the actions. `title` is `h.title` with
 * markup in it, where its words need some.
 */
export function HeadlineCard({
  h,
  title = h.title,
  children,
}: {
  h: Omit<ProDashboardView['headline'], 'situation'> & { situation: string };
  title?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      className={h.evidence ? styles.hl : `${styles.hl} ${styles.solo}`}
      data-v2-situation={h.situation}
    >
      <div className={styles.hlIn}>
        <div className={styles.hlL}>
          <p className={styles.eyebrow}>{h.meta}</p>
          <Heading level={1} size="m" className={styles.h1}>
            {title}
          </Heading>
          <p className={styles.lead}>{h.lead}</p>
          {h.actions.length || children ? (
            <div className={styles.do}>
              {h.actions.map((a) => (
                <Act key={a.label} a={a} />
              ))}
              {children}
            </div>
          ) : null}
        </div>
        {h.evidence ? (
          <div className={styles.ev}>
            <h2 className={styles.evTitle}>{h.evidence.title}</h2>
            {h.evidence.steps ? (
              <ol className={styles.steps}>
                {h.evidence.steps.map((st) => (
                  <li key={st.label} className={styles[st.state]} data-v2-state={st.state}>
                    <span>{st.label}</span>
                    <span className={styles.t}>{st.at}</span>
                  </li>
                ))}
              </ol>
            ) : null}
            {h.evidence.rows.map((r) => (
              <div key={r.label} className={styles.evr}>
                <b>
                  <SiteName name={r.label} />
                </b>
                <span className={styles.v} data-v2-fact-value="">
                  {r.value}
                </span>
                {r.note ? <span className={styles.sub}>{r.note}</span> : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/**
 * Getting started (the owner's approval of 8 Dec: no "Hide this"). The design's footnote, "each
 * step ticks itself… Hide this…", is left out: steps 3 and 4 have no record to tick from yet.
 */
function GettingStarted({ g }: { g: NonNullable<ProDashboardView['gettingStarted']> }) {
  return (
    <Card as="section" className={shared.panel}>
      <CardHead title={g.title} sub={g.note} />
      <ol className={styles.gs}>
        {g.steps.map((st, i) => (
          <li key={st.key} className={st.done ? styles.gsDone : undefined} data-v2-step={st.key}>
            {st.done ? (
              <svg className={styles.tick} viewBox="0 0 16 16" role="img" aria-label="Done">
                <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
              </svg>
            ) : (
              <span className={styles.gsN} aria-hidden="true">
                {i + 1}
              </span>
            )}
            <div>
              <b>{st.title}</b>
              <span className={styles.sub}>{st.line}</span>
            </div>
            {st.action ? (
              <a className={styles.lnk} href={st.action.href}>
                {st.action.label}
              </a>
            ) : null}
          </li>
        ))}
      </ol>
    </Card>
  );
}

/**
 * The watched sites. A click anywhere on a row opens its site: the host's link is stretched over the
 * row (`.siteLink`), so the row has one tab stop for it and needs no script. The row's own actions,
 * in one menu, sit above that link.
 */
function Sites({ data }: Props) {
  const { sites } = data;
  return (
    <Card as="section" className={shared.panel}>
      <CardHead title={COPY.plan.sites} sub={sites.line}>
        {/* With no site yet, the headline and Getting started both link to the card. */}
        {data.addSite && sites.rows.length ? (
          <Button href="#add-site" size="sm">
            {COPY.addSite.title}
          </Button>
        ) : null}
      </CardHead>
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
              <a href={r.href} className={styles.siteLink}>
                <SiteName name={r.host} />
              </a>
              <span className={styles.sched}>{r.schedule}</span>
            </span>,
            <GradeText key="s" grade={r.seo} />,
            <GradeText key="a" grade={r.ai} />,
            <StatusPill key="w" state={r.weekTone}>
              {r.week}
            </StatusPill>,
            <span key="n" className={styles.next} data-v2-next-check="">
              {r.next?.time ? (
                <>
                  <span>{r.next.day}</span> <span>{r.next.time}</span>
                </>
              ) : (
                (r.next?.day ?? '—')
              )}
            </span>,
            <RowMenu
              key="x"
              label={COPY.sites.actionsLabel}
              context={`for ${r.host}`}
              items={r.actions.map((a) => ({
                key: a.label,
                control: <ActionControl action={a} variant="quiet" />,
              }))}
            />,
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

/** The add-site card, drawn whenever the reader may add a site; `#add-site` links go to it. */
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
          {/* Quiet: the headline holds the page's one accent (rule 3). */}
          <Button type="submit" variant="quiet">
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
  monitoring,
}: Props & {
  /** A refused form's notice (the add-site form at the limit), on a live page. */
  notice?: NoticeView | null;
  /** Today's monitoring status of each watched site; none where V2_MONITORING_UI is off. */
  monitoring?: readonly MonitoringStatusView[] | null;
}) {
  return (
    <AccountFrame shell={data.shell}>
      <Notice notice={notice} />
      <HeadlineCard h={data.headline} />
      {monitoring ? <MonitoringStatuses statuses={monitoring} /> : null}
      {data.gettingStarted ? <GettingStarted g={data.gettingStarted} /> : null}
      <Sites data={data} />
      {data.changes ? <Changes changes={data.changes} /> : null}
      <PlanUse data={data} />
      {data.addSite ? <AddSite add={data.addSite} /> : null}
    </AccountFrame>
  );
}
