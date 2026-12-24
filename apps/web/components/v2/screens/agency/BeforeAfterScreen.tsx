import { Card } from '../../Card';
import { StatusPill } from '../../StatusPill';
import { Table } from '../../Table';
import { BEFORE_AFTER_COPY as COPY } from '../../../../lib/v2/copy/client-before-after';
import type { BeforeAfterView } from '../../../../lib/v2/view/client-before-after';
import { AccountFrame } from '../account/AccountFrame';
import { ActionControl } from '../account/ActionControl';
import { Notice, type NoticeView } from '../account/Notice';
import { CardHead } from '../account/parts';
import shared from '../account/AccountScreen.module.css';
import styles from './AgencyScreen.module.css';

/**
 * A client's before-and-after page (issue #541): what its first and latest checks measured, the
 * findings a check verified as fixed between them, and those still open. With one result it is that
 * check alone, and the way to a second one.
 */
export function BeforeAfterScreen({
  data,
  notice,
}: {
  data: BeforeAfterView;
  /** A refused form's notice, on a live page. */
  notice?: NoticeView | null;
}) {
  const { header, one, measures, fixed, open } = data;
  const M = COPY.measures.columns;
  const F = COPY.fixed.columns;
  const O = COPY.open.columns;
  const text = (s: string) => <span className={styles.fixName}>{s}</span>;
  // Mono for a measured value, the text face for a word in its place ("withheld").
  const value = (s: string | null) =>
    s !== null && /\d/.test(s) ? <span className={shared.mono}>{s}</span> : s;
  return (
    <AccountFrame shell={data.shell} currentIs="location">
      <header className={shared.header}>
        <div>
          <h1 className={shared.title}>{header.title}</h1>
          <div className={shared.line}>{header.line}</div>
        </div>
        <div className={shared.actions}>
          <ActionControl action={header.back} size="sm" />
        </div>
      </header>
      <Notice notice={notice} />

      {one ? (
        <Card as="section" className={shared.panel}>
          <CardHead title={one.title}>
            {one.run ? <ActionControl action={one.run} size="md" /> : null}
          </CardHead>
          <div className={shared.note}>{one.body}</div>
        </Card>
      ) : null}

      <Card as="section" className={shared.panel}>
        <CardHead title={measures.title} />
        <Table
          label={COPY.measures.label}
          shade
          rowHeader
          className={shared.rowHeaded}
          columns={[
            { header: M.measure },
            { header: measures.beforeLabel, numeric: true },
            ...(measures.afterLabel === null
              ? []
              : [
                  { header: measures.afterLabel, numeric: true },
                  { header: M.change, numeric: true },
                ]),
          ]}
          rows={measures.rows.map((r) => ({
            key: r.key,
            cells: [
              r.label,
              value(r.before),
              ...(measures.afterLabel === null ? [] : [value(r.after), r.change]),
            ],
          }))}
        />
        {measures.notes.map((n) => (
          <div key={n} className={shared.note}>
            {n}
          </div>
        ))}
      </Card>

      {fixed ? (
        <Card as="section" className={shared.panel}>
          <CardHead title={fixed.title} />
          {fixed.rows.length ? (
            <Table
              label={COPY.fixed.label}
              shade
              rowHeader
              className={shared.rowHeaded}
              columns={[
                { header: F.fix },
                { header: F.found },
                { header: F.verified },
                { header: F.proof, numeric: true },
              ]}
              rows={fixed.rows.map((r) => ({
                key: r.key,
                cells: [
                  text(r.name),
                  r.found,
                  <StatusPill key="v" state="ok">
                    {r.verified}
                  </StatusPill>,
                  <span key="p" className={shared.nowrap}>
                    <ActionControl action={r.proof} variant="quiet" />
                  </span>,
                ],
              }))}
            />
          ) : (
            <div className={shared.note}>{fixed.empty}</div>
          )}
        </Card>
      ) : null}

      <Card as="section" className={shared.panel}>
        <CardHead title={open.title} />
        {open.rows.length ? (
          <Table
            label={COPY.open.label}
            shade
            rowHeader
            className={shared.rowHeaded}
            columns={[{ header: O.fix }, { header: O.found }, { header: O.status }]}
            rows={open.rows.map((r) => ({
              key: r.key,
              cells: [
                text(r.name),
                r.found,
                <StatusPill key="s" state={r.status.state}>
                  {r.status.label}
                </StatusPill>,
              ],
            }))}
          />
        ) : (
          <div className={shared.note}>{open.empty}</div>
        )}
      </Card>
    </AccountFrame>
  );
}
