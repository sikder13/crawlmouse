import { Button } from '../../Button';
import { Card } from '../../Card';
import { Select } from '../../Select';
import { StatusPill } from '../../StatusPill';
import { BEFORE_AFTER_COPY as COPY } from '../../../../lib/v2/copy/client-before-after';
import { OPEN_FINDINGS_ANCHOR } from '../../../../lib/v2/view/account-actions';
import type { BeforeAfterView, PageJumpView } from '../../../../lib/v2/view/client-before-after';
import { AccountFrame } from '../account/AccountFrame';
import { ActionControl } from '../account/ActionControl';
import { Notice, type NoticeView } from '../account/Notice';
import { CardHead } from '../account/parts';
import { FilterGroup } from '../changes-log/ChangesLogScreen';
import shared from '../account/AccountScreen.module.css';
import styles from './AgencyScreen.module.css';
import { StackedTable } from './StackedTable';

/** "Page [2] of 3" and Go: a GET form, so it opens the page without script. */
function PageJump({ jump }: { jump: PageJumpView }) {
  const J = COPY.open.jump;
  return (
    <form method="get" action={jump.action} className={styles.jump}>
      {Object.entries(jump.fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <span aria-hidden="true">{J.page}</span>
      <Select
        id="open-findings-page"
        label={J.label}
        hideLabel
        name="page"
        options={Array.from({ length: jump.pages }, (_, i) => ({
          value: String(i + 1),
          label: String(i + 1),
        }))}
        defaultValue={String(jump.page)}
      />
      <span>{jump.of}</span>
      <Button type="submit" size="sm">
        {J.go}
      </Button>
    </form>
  );
}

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
        <StackedTable
          label={COPY.measures.label}
          columns={[
            { header: M.measure },
            {
              header: measures.beforeLabel,
              numeric: true,
              saysName: measures.afterLabel === null,
            },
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
            <StackedTable
              label={COPY.fixed.label}
              columns={[
                { header: F.fix },
                { header: F.found },
                { header: F.verified },
                { header: F.proof, numeric: true, saysName: true },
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

      <Card
        as="section"
        id={OPEN_FINDINGS_ANCHOR}
        className={`${shared.panel} ${styles.openFindings}`}
      >
        <CardHead title={open.title} />
        {open.filter ? (
          <nav className={styles.filters} aria-label={COPY.open.filter.label}>
            <FilterGroup name={open.filter.name} links={open.filter.links} />
          </nav>
        ) : null}
        {open.rows.length ? (
          <StackedTable
            label={COPY.open.label}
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
        {open.pages ? (
          <div className={`${shared.foot} ${styles.pager}`}>
            <span>{open.pages.shown}</span>
            <PageJump jump={open.pages.jump} />
            <span className={shared.actions}>
              {[open.pages.first, open.pages.previous, open.pages.more, open.pages.last].map((a) =>
                a ? <ActionControl key={a.label} action={a} variant="quiet" /> : null,
              )}
            </span>
          </div>
        ) : null}
      </Card>
    </AccountFrame>
  );
}
