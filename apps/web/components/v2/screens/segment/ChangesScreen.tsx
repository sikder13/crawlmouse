import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { StatusPill } from '../../StatusPill';
import { Table, type TableColumn } from '../../Table';
import { VerdictCell } from '../../VerdictCell';
import type { ChangeRowView, ChangesView } from '../../../../lib/v2/view/segment/changes';
import { SegmentShell } from './SegmentShell';
import { VerdictCard } from './SegmentParts';
import layout from '../../layout.module.css';
import styles from './SegmentScreen.module.css';
import own from './ChangesScreen.module.css';

/** A change's cause, and the diff the check found, as the cause cell draws them. */
function causeOf(r: ChangeRowView) {
  return (
    <>
      {r.cause}
      {r.diff.length ? (
        <pre className={own.diff}>{r.diff.map((l) => `${l.sign} ${l.line}`).join('\n')}</pre>
      ) : null}
    </>
  );
}

/**
 * Change rows, the site's own and the example's alike. The pages and who-was-told columns appear
 * only when the rows carry them (the example does not), and the site column only on rows that name
 * one (the account's Changes log; never on this page).
 */
export function ChangeTable({ label, rows }: { label: string; rows: ChangeRowView[] }) {
  const site = rows.some((r) => r.site !== undefined);
  const pages = rows.some((r) => r.pages !== null);
  const told = rows.some((r) => r.told !== null);
  const columns: TableColumn[] = [
    ...(site ? [{ header: 'Site', mono: true }] : []),
    { header: 'When', mono: true, muted: true },
    { header: 'What changed' },
    { header: 'Where', mono: true },
    ...(pages ? [{ header: 'Pages', numeric: true }] : []),
    { header: 'Effect', mono: true },
    { header: 'Cause we found' },
    ...(told ? [{ header: 'Who was told' }] : []),
  ];
  return (
    <Table
      label={label}
      columns={columns}
      rows={rows.map((r) => ({
        key: r.key,
        cells: [
          ...(site
            ? [
                <span key="s" className={own.site}>
                  {r.site ?? '—'}
                </span>,
              ]
            : []),
          <span key="w" className={own.when}>
            {r.when}
          </span>,
          <span key="c" className={own.what}>
            <StatusPill state={r.pill.state}>{r.pill.label}</StatusPill> {r.summary}
            {r.subject ? <span className={own.subject}>· {r.subject}</span> : null}
            {r.verdict ? (
              <VerdictCell verdict={r.verdict.verdict} evidence={r.verdict.evidence} />
            ) : null}
          </span>,
          r.where,
          ...(pages ? [r.pages ?? '—'] : []),
          r.effect,
          site ? (
            <span key="k" className={own.logCause}>
              {causeOf(r)}
            </span>
          ) : (
            causeOf(r)
          ),
          ...(told
            ? [
                site ? (
                  <span key="t" className={own.logTold}>
                    {r.told ?? '—'}
                  </span>
                ) : (
                  (r.told ?? '—')
                ),
              ]
            : []),
        ],
      }))}
    />
  );
}

/**
 * Changes as cards, one per change, as the owner-approved file draws them (d2 research,
 * v2-audit-sections.html, `data-tab="changes"`): the time and pill, what changed, its facts as
 * labelled lines, then the diff the check found.
 */
function ChangeCards({ label, rows }: { label: string; rows: ChangeRowView[] }) {
  return (
    <div className={own.cards} role="group" aria-label={label}>
      {rows.map((r) => (
        <article key={r.key} className={own.card}>
          <div className={`${layout.row} ${own.cardHead}`}>
            <span className={own.when}>{r.when}</span>
            <StatusPill state={r.pill.state}>{r.pill.label}</StatusPill>
          </div>
          <Heading level={3} size="s" className={own.summary}>
            {r.summary}
            {r.subject ? <span className={own.subject}> · {r.subject}</span> : null}
          </Heading>
          {r.verdict ? (
            <VerdictCell verdict={r.verdict.verdict} evidence={r.verdict.evidence} />
          ) : null}
          <dl className={own.facts}>
            <dt>Where</dt>
            <dd className={own.mono}>{r.where}</dd>
            {r.pages !== null ? (
              <>
                <dt>Pages</dt>
                <dd>{r.pages}</dd>
              </>
            ) : null}
            <dt>Effect on grades</dt>
            <dd>{r.effect}</dd>
            <dt>Cause</dt>
            <dd>{r.cause}</dd>
            {r.told !== null ? (
              <>
                <dt>Who was told</dt>
                <dd>{r.told}</dd>
              </>
            ) : null}
          </dl>
          {r.diff.length ? (
            <pre className={own.diff}>{r.diff.map((l) => `${l.sign} ${l.line}`).join('\n')}</pre>
          ) : null}
        </article>
      ))}
    </div>
  );
}

/**
 * Changes, as the owner-approved file draws it (CTO note 093): on a first audit, why there is nothing yet and what a change will
 * look like; after a re-check, the changes it found. Then the site's audits.
 */
export function ChangesScreen({ data }: { data: ChangesView }) {
  const { frame } = data;
  const keep = data.keep ? { ...data.keep, primary: true } : null;
  return (
    <SegmentShell frame={frame} keep={keep} nextPrimary={false}>
      <VerdictCard
        frame={frame}
        title={data.headline.title}
        pill={data.headline.pill}
        body={data.body}
        tiles={data.tiles}
        coverage={data.coverage}
      />
      {data.example ? (
        <Card as="section" className={styles.panel}>
          <div className={`${layout.row} ${styles.hd}`}>
            <div>
              <Heading level={2} size="s">
                What a change looks like here
              </Heading>
              <div className={styles.sub}>
                An example from another store, names removed, so you know what the email and this
                list will say. Your own rows start with the second check.
              </div>
            </div>
            <StatusPill state="neutral">example</StatusPill>
          </div>
          <ChangeCards label="Example change log" rows={data.example} />
          <div className={own.foot}>
            One email per check that finds a change, from alerts@crawlmouse.com, with the rows above
            in it. Checks that find nothing send nothing.
          </div>
        </Card>
      ) : (
        <Card as="section" className={styles.panel}>
          <div className={`${layout.row} ${styles.hd}`}>
            <Heading level={2} size="s">
              What this check found
            </Heading>
          </div>
          <ChangeCards label="Changes found at this check" rows={data.rows} />
        </Card>
      )}
      <Card as="section" className={own.history}>
        <Heading level={2} size="s">
          Your audit history
        </Heading>
        <ul className={own.historyList}>
          {data.history.map((h, i) => (
            <li key={h.key} className={`${layout.row} ${own.historyRow}`}>
              <span className={own.historyWhen}>{h.when}</span>
              <span className={own.historyLabel}>{h.label}</span>
              <Button
                variant="quiet"
                size="sm"
                href={h.href ?? (i === 0 ? frame.tabs[0]!.href : '#')}
              >
                Open
              </Button>
            </li>
          ))}
        </ul>
        {data.historyNote ? <div className={own.note}>{data.historyNote}</div> : null}
      </Card>
    </SegmentShell>
  );
}
