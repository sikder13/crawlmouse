import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { StatusPill } from '../../StatusPill';
import { RecordTable } from '../../RecordTable';
import { listOf } from '../../../../lib/v2/format';
import { WEIGHT_SCORED, type SignalsView } from '../../../../lib/v2/view/segment/signals';
import { capitalise, numberWord } from '../../../../lib/v2/words';
import { SeenNoEffect, VerdictCard } from './SegmentParts';
import { SignalFixes } from './SignalFixes';
import { SegmentShell } from './SegmentShell';
import layout from '../../layout.module.css';
import styles from './SegmentScreen.module.css';
import own from './SignalsScreen.module.css';

/**
 * Agent-readiness signals, as the owner-approved file draws it (d2 research, v2-audit-sections.html,
 * `data-tab="signals"`; CTO note 093): the verdict, one framed table of the signals with what the
 * check found and what each is worth (a card per signal on a phone), the competitor against this
 * site, and the ask to compare one when the reader's plan compares none.
 */
export function SignalsScreen({ data }: { data: SignalsView }) {
  const { frame, competitor } = data;
  // The table is headed "The N signals that count", so it holds those alone. The Watching fold holds
  // the rest, a signal the check did not record included, so none is listed twice (CTO note 095).
  const tabled = data.rows.filter((r) => r.weight === WEIGHT_SCORED);
  const watched = data.rows.filter((r) => r.weight !== WEIGHT_SCORED);
  const toFix = tabled.filter((r) => r.status.state === 'bad');
  const untested = tabled.filter((r) => r.status.state !== 'bad' && r.status.state !== 'ok');
  return (
    <SegmentShell frame={frame} keep={data.keep} nextPrimary>
      <VerdictCard
        frame={frame}
        title={data.headline.title}
        pill={data.headline.pill}
        body={data.body}
        tiles={data.tiles}
        coverage={data.coverage}
      />
      <SignalFixes
        items={toFix.map((r) => ({
          key: r.signal,
          title: r.name,
          text: (
            <>
              {r.advice} {r.lift}.
            </>
          ),
          evidence: r.where,
        }))}
        empty={
          !tabled.length
            ? 'No signal counts towards the grade yet.'
            : untested.length
              ? `Nothing to fix in what we could test. Not tested: ${listOf(untested.map((r) => r.name))}.`
              : 'Every signal that counts towards the grade is present.'
        }
        aside={tabled.length ? 'the signals that count towards the grade' : undefined}
      />
      <SeenNoEffect
        heading="Watching, no effect on your grade yet"
        summary={watched.map((r) => r.name).join(', ')}
        rows={watched.map((r) => ({
          name: r.name,
          text: `${capitalise(r.status.label)}: ${r.where}. ${r.advice}`,
          tag: r.recommendation.cls === 'experimental' ? r.recommendation : undefined,
        }))}
      />
      {tabled.length ? (
        <Card as="section" className={styles.panel}>
          <div className={`${layout.row} ${own.head}`}>
            <Heading level={2} size="s">
              {tabled.length === 1
                ? 'The signal that counts'
                : `The ${numberWord(tabled.length)} signals that count`}
            </Heading>
            <span className={own.tested}>{data.coverage.read}</span>
          </div>
          <div className={own.body}>
            <RecordTable
              label="Agent-readiness signals"
              columns={[
                { header: 'Signal' },
                { header: 'Status' },
                { header: 'What to do' },
                { header: 'Measured effect' },
                { header: 'Who reads it' },
                { header: 'Grade' },
              ]}
              rows={tabled.map((r) => ({
                key: r.signal,
                cells: [
                  <>
                    <b className={own.name}>{r.name}</b>
                    <span className={own.where}>{r.where}</span>
                  </>,
                  <StatusPill key="s" state={r.status.state}>
                    {r.status.label}
                  </StatusPill>,
                  r.advice,
                  r.lift,
                  r.readers,
                  r.weight,
                ],
              }))}
            />
          </div>
        </Card>
      ) : null}
      {/* F-256: on a plan that compares competitors, each compared one in full, with no ask. */}
      {data.compared.map((c) => (
        <Against key={c.host} host={c.host} verdict={c.verdict} rows={c.rows} />
      ))}
      {data.compared.length === 0 && competitor ? (
        <Against host={competitor.host} verdict={competitor.verdict} rows={competitor.rows} />
      ) : null}
      {data.compared.length === 0 ? <CompareAsk frame={frame} /> : null}
    </SegmentShell>
  );
}

interface CompareRow {
  measure: string;
  own: string;
  theirs: string;
  pro?: boolean;
}

/** "Against <host>": this site and one competitor, measure by measure (the file's `.mtx`). */
function Against({
  host,
  verdict,
  rows,
}: {
  host: string;
  verdict: string | null;
  rows: CompareRow[];
}) {
  return (
    <Card as="section" className={styles.panel}>
      <div className={own.against}>
        <Heading level={2} size="s">
          Against {host}
        </Heading>
        {verdict ? <p className={own.verdict}>{verdict}</p> : null}
      </div>
      <div className={own.body}>
        <RecordTable
          label={`Against ${host}`}
          columns={[{ header: 'Measure' }, { header: 'You' }, { header: host }]}
          rows={rows.map((r) => ({
            key: r.measure,
            cells: [
              r.measure,
              <span key="o" className={own.num}>
                {r.own}
              </span>,
              <span key="t" className={r.pro ? `${own.num} ${layout.mut}` : own.num}>
                {r.theirs}
              </span>,
            ],
          }))}
        />
      </div>
    </Card>
  );
}

/**
 * The ask when no competitor is compared: an unkept audit is asked to keep it (the keep card), a
 * kept one read on Free goes to the plan page. A paid plan compares one and never sees this.
 */
function CompareAsk({ frame }: { frame: SignalsView['frame'] }) {
  const unkept = frame.keptUntil !== null;
  const href = unkept ? '#keep' : frame.offerHref;
  if (!href) return null;
  return (
    <Card as="section" className={`${styles.panel} ${own.ask}`}>
      <div>
        <Heading level={3} size="s">
          Compare with a competitor, with Pro
        </Heading>
        <p className={own.askText}>
          Pro compares each site with the competitors you name: crawler access, text without
          JavaScript and the signals, side by side.
        </p>
      </div>
      <Button size="sm" href={href}>
        {unkept ? 'Keep this audit' : 'Start 14 days of Pro'}
      </Button>
    </Card>
  );
}
