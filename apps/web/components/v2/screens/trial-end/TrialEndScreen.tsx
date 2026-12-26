import { Card } from '../../Card';
import { Table } from '../../Table';
import type { TrialEndedView, TrialEndView, TrialRowView } from '../../../../lib/v2/view/trial-end';
import { AccountFrame } from '../account/AccountFrame';
import { ActionControl } from '../account/ActionControl';
import { CardHead } from '../account/parts';
import shared from '../account/AccountScreen.module.css';
import styles from './TrialEndScreen.module.css';

/** "Stays, on Free" or "Pauses, until Pro": what it is, then what happens to it. */
function List({
  title,
  label,
  rows,
  columns,
  d2 = false,
}: {
  title: string;
  label: string;
  rows: TrialRowView[];
  columns: TrialEndView['columns'];
  /** D2's after-trial page (v2-small-pages.html, te_*): a ruled table under a muted label. */
  d2?: boolean;
}) {
  return (
    <section className={d2 ? styles.teList : styles.list}>
      <h3 className={d2 ? styles.teLh : styles.listHead}>{title}</h3>
      <Table
        label={label}
        headersHidden
        rowHeader
        className={d2 ? `${styles.prose} ${styles.teTable}` : styles.prose}
        columns={[{ header: columns.what }, { header: columns.how }]}
        rows={rows.map((r) => ({
          key: r.what,
          cells: [
            r.what,
            <span key="h" className={styles.muted}>
              {r.how}
            </span>,
          ],
        }))}
      />
    </section>
  );
}

/** What the trial did: its checks, its first audit, what it caught after, the fixes. */
function DidCard({
  did,
  tables,
  columns,
  d2 = false,
}: {
  did: TrialEndView['did'];
  tables: TrialEndView['tables'];
  columns: TrialEndView['columns'];
  /** D2's after-trial page: its "What Pro did" panel and ruled table. */
  d2?: boolean;
}) {
  return (
    <Card as="section" className={d2 ? `${shared.panel} ${styles.tePanel}` : shared.panel}>
      <CardHead large={d2} title={did.title} sub={did.sub} />
      <Table
        label={tables.did}
        headersHidden
        rowHeader
        className={d2 ? `${styles.prose} ${styles.teTable} ${styles.teDid}` : undefined}
        columns={[
          { header: columns.item },
          { header: columns.value, numeric: true, mono: true },
          { header: columns.detail },
        ]}
        rows={did.rows.map((r) => ({
          key: r.label,
          cells: [
            r.label,
            r.value,
            <span key="d" className={styles.muted} data-v2-verdicts={r.verdicts.join(' ')}>
              {r.detail}
            </span>,
          ],
        }))}
      />
    </Card>
  );
}

/**
 * Final-TrialEnd, read at the reminder three days before the trial ends: what changes and what does
 * not, what the trial did, and the two choices. On a trial with no card the orange element keeps the
 * plan; a trial with a card becomes the plan by itself and has none. The rail's trial card leaves the
 * plan to this page (`plan: 'page'`).
 */
export function TrialEndScreen({ data }: { data: TrialEndView }) {
  const { header, banner, did, columns, tables } = data;
  return (
    <AccountFrame shell={data.shell} currentIs="location">
      <header className={shared.header}>
        <div>
          <h1 className={shared.title}>{header.title}</h1>
          <div className={shared.line}>{header.line}</div>
        </div>
        <div className={shared.actions}>
          {header.actions.map((a) => (
            <ActionControl key={a.label} action={a} />
          ))}
        </div>
      </header>

      <Card as="section" className={styles.banner}>
        <div className={styles.bannerHead}>
          <div className={styles.bannerText}>
            <h2 className={styles.bannerTitle}>{banner.title}</h2>
            <div className={styles.bannerSub}>{banner.sub}</div>
          </div>
          <div className={shared.actions}>
            {banner.keep ? <ActionControl action={banner.keep} size="md" /> : null}
            {banner.end ? <ActionControl action={banner.end} variant="quiet" size="md" /> : null}
          </div>
        </div>
        <div className={styles.lists}>
          <List title={data.staysTitle} label={tables.stays} rows={data.stays} columns={columns} />
          <List
            title={data.pausesTitle}
            label={tables.pauses}
            rows={data.pauses}
            columns={columns}
          />
        </div>
      </Card>

      <DidCard did={did} tables={tables} columns={columns} />

      <div className={`${shared.two} ${shared.twoWide}`}>
        <Card as="section" className={shared.panel}>
          <CardHead title={data.keepTitle} />
          <p className={styles.text}>{data.keepText}</p>
        </Card>
        <Card as="section" className={shared.panel}>
          <CardHead title={data.endTitle} />
          <p className={styles.text}>{data.endText}</p>
        </Card>
      </div>
    </AccountFrame>
  );
}

/**
 * Trial ending after the end: the account back on Free, what stays and what is paused, and the
 * plan to choose again, the page's one orange element.
 */
export function TrialEndedScreen({ data }: { data: TrialEndedView }) {
  const { header, banner, did, columns, tables } = data;
  return (
    <AccountFrame shell={data.shell} currentIs="location">
      <header className={shared.header} data-v2-te="">
        <div>
          <h1 className={`${shared.title} ${styles.teH1}`}>{header.title}</h1>
          <div className={`${shared.line} ${styles.teLine}`}>{header.line}</div>
        </div>
      </header>

      {/* What the trial did, above the plan to choose again (note 049); an addition to the lock. */}
      <div data-v2-addition="">
        <DidCard did={did} tables={tables} columns={columns} d2 />
      </div>

      <Card as="section" className={styles.teBanner}>
        <div className={styles.bannerHead}>
          <div className={styles.bannerText}>
            <h2 className={styles.teBt}>{banner.title}</h2>
            <div className={styles.teBs}>{banner.sub}</div>
          </div>
          <div className={`${shared.actions} ${styles.teAct}`}>
            {banner.keep ? <ActionControl action={banner.keep} size="md" /> : null}
          </div>
        </div>
        <div className={styles.teLists}>
          <List
            title={data.staysTitle}
            label={tables.stays}
            rows={data.stays}
            columns={columns}
            d2
          />
          <List
            title={data.pausesTitle}
            label={tables.pauses}
            rows={data.pauses}
            columns={columns}
            d2
          />
        </div>
      </Card>
    </AccountFrame>
  );
}
