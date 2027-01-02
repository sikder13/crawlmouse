/**
 * A proof report as a report document (issue #647), which `renderPdf` draws: the page's own strings
 * (`proofFromRecord`), section by section in the page's order. The PDF renderer draws text and tables, so
 * the grades over the period are a table of the chart's points.
 */
import { wholeScore } from '../letters';
import { PROOF_LIST_COPY, PROOF_REPORT_COPY as COPY } from '../copy/proof-reports';
import { footerLine } from '../copy/report-doc';
import type { ProofReport } from '../view/proof-from-record';
import type { DocBlock, ReportDoc } from './generate';

const text = (t: string): DocBlock => ({ type: 'text', text: t });

/** A score as the page writes it. */
const score = (n: number | null): string => (n === null ? COPY.notGraded : String(wholeScore(n)));

function gradesBlock({ chart, chartNote }: ProofReport): DocBlock {
  if (chart === null) return text(chartNote);
  return {
    type: 'table',
    caption: chart.caption,
    columns: [COPY.columns.audit, COPY.seo, COPY.ai],
    rows: chart.dates.map((date, i) => [date, score(chart.seo[i]!), score(chart.ai[i]!)]),
  };
}

export function proofDoc(p: ProofReport, { home }: { home: string }): ReportDoc {
  const C = COPY.columns;
  return {
    title: p.title,
    lines: [PROOF_LIST_COPY.proof, p.host, p.period],
    sections: [
      {
        heading: p.stands.title,
        blocks: [
          text(p.lead),
          {
            type: 'facts',
            rows: p.stands.rows.map((r) => ({
              label: r.label,
              value: r.note === null ? r.value : `${r.value}, ${r.note}`,
            })),
          },
        ],
      },
      { heading: COPY.chart, blocks: [gradesBlock(p)] },
      {
        heading: COPY.fixes,
        blocks: [
          p.fixes.length
            ? {
                type: 'table',
                caption: COPY.fixesCaption,
                columns: [C.fix, C.before, C.after, C.proven],
                rows: p.fixes.map((f) => [f.fix, f.before, f.after, f.proven]),
              }
            : text(COPY.noFixes),
        ],
      },
      {
        heading: COPY.incidents,
        blocks: [
          p.incidents.length
            ? {
                type: 'table',
                caption: COPY.incidentsCaption,
                columns: [C.started, C.what, C.lasted, C.state],
                rows: p.incidents.map((i) => [i.started, i.what, i.lasted, i.state.label]),
              }
            : text(COPY.noIncidents),
        ],
      },
      // Under its heading, as on the page: the document's own not-measured list has none.
      { heading: COPY.notMeasured, blocks: p.notMeasured.map(text) },
    ],
    notMeasured: [],
    footer: { text: footerLine(p.made), href: home },
  };
}
