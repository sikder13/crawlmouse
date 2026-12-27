import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { VERDICTS } from '../../verdicts';
import { hasPacketToCopy } from '../../../../lib/v2/view/no-packet';
import type { AccessView, MatrixGroup } from '../../../../lib/v2/view/segment/access';
import { capitalise } from '../../../../lib/v2/words';
import { AccessMatrix } from './AccessMatrix';
import { ExportCsv, FixThese, ProLine, SeenNoEffect, VerdictCard } from './SegmentParts';
import { SegmentShell } from './SegmentShell';
import layout from '../../layout.module.css';
import styles from './SegmentScreen.module.css';

/**
 * What the page saw that the grade does not count (d1/092): every crawler outside the scored
 * group, with its verdict, the cause the engine found, and why it is not scored. Built by iterating
 * the matrix's groups, so it names only crawlers the audit tested (§10).
 */
export function seenNoEffect(groups: MatrixGroup[]) {
  const unscored = groups.filter((g) => g.group !== 'ai_search');
  const rows = unscored.flatMap((g) =>
    g.rows.map((r) => ({
      name: r.ua,
      text: `${capitalise(VERDICTS[r.verdict].label)}${r.cause ? `: ${r.cause}` : ''}. ${capitalise(g.note)}.`,
    })),
  );
  const summary = unscored
    .flatMap((g) => g.rows)
    .map((r) => `${r.ua} ${VERDICTS[r.verdict].label}`)
    .join('; ');
  return { rows, summary };
}

/**
 * Crawler access, to d1/092: the head, the fixes ranked, what was seen with no effect on the grade
 * (folded), then what each crawler got back by section with the raw evidence behind each cell, and
 * the Pro line.
 */
export function AccessScreen({ data }: { data: AccessView }) {
  const { frame, headline } = data;
  const seen = seenNoEffect(data.groups);
  return (
    <SegmentShell frame={frame} keep={data.keep} nextPrimary={!hasPacketToCopy(data.fixes)}>
      <VerdictCard
        frame={frame}
        title={headline.title}
        pill={headline.pill}
        body={headline.body}
        tiles={data.tiles}
        coverage={{ pages: data.coverage }}
      />
      <FixThese id="fixes" fixes={data.fixes} asks={frame} />
      <SeenNoEffect summary={seen.summary} rows={seen.rows} />
      <Card as="section" className={styles.panel}>
        <div className={`${layout.row} ${styles.hd}`}>
          <div>
            <Heading level={2} size="s">
              What each crawler got back, by section of the site
            </Heading>
            <div className={styles.sub}>{data.method}</div>
          </div>
          <div className={`${layout.row} ${styles.hdActions}`}>
            <Button variant="quiet" size="sm" href="#evidence">
              Raw responses
            </Button>
            <ExportCsv frame={frame} offer="Export CSV with Pro" />
          </div>
        </div>
        <AccessMatrix
          columns={data.columns}
          groups={data.groups}
          showText={data.showText}
          textLine={data.textLine}
          evidence={data.evidence}
          initial={data.initial}
          noEvidence={data.noEvidence}
          cellWithoutEvidence={data.cellWithoutEvidence}
          footnote={data.footnote}
        />
      </Card>
      <ProLine
        lead="A CDN or firewall update can block a crawler overnight."
        text="Pro re-checks these crawlers weekly and emails you the day one is stopped."
        href={frame.offerHref}
      />
    </SegmentShell>
  );
}
