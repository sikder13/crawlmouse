import { Card } from '../../Card';
import { GradeHistory } from '../../GradeHistory';
import { StatusPill } from '../../StatusPill';
import { PROOF_REPORT_COPY as COPY } from '../../../../lib/v2/copy/proof-reports';
import { REPORTS_COPY } from '../../../../lib/v2/copy/reports';
import type { ProofFileView } from '../../../../lib/v2/view/proof-file';
import type { ProofReport } from '../../../../lib/v2/view/proof-from-record';
import type { ProofReportView } from '../../../../lib/v2/view/proof-reports';
import { AccountFrame } from '../account/AccountFrame';
import { ActionControl } from '../account/ActionControl';
import shared from '../account/AccountScreen.module.css';
import { CardHead } from '../account/parts';
import board from '../agency/BoardTable.module.css';
import { StackedTable } from '../agency/StackedTable';
import { CopyText } from '../segment/CopyText';
import { HeadlineCard } from '../dashboard-pro/ProDashboardScreen';

function Chart({ chart, note }: { chart: ProofReport['chart']; note: string }) {
  return (
    <Card as="section" className={shared.panel}>
      <CardHead title={COPY.chart} />
      {chart ? (
        <>
          <div className={board.chart}>
            <GradeHistory
              label={COPY.chart}
              labels={chart.labels}
              dates={chart.dates}
              series={[
                { name: COPY.seo, values: chart.seo },
                { name: COPY.ai, values: chart.ai, dashed: true },
              ]}
              caption={chart.caption}
              fill
            />
          </div>
          {/* The table a screen reader gets in the drawing's place names both lines itself. */}
          <ul className={board.key} aria-hidden="true">
            <li>
              <span className={board.line} />
              {COPY.seo}
            </li>
            <li>
              <span className={board.dashed} />
              {COPY.ai}
            </li>
          </ul>
        </>
      ) : (
        <p className={board.panelNote}>{note}</p>
      )}
    </Card>
  );
}

function Fixes({ rows }: { rows: ProofReport['fixes'] }) {
  const C = COPY.columns;
  return (
    <Card as="section" className={shared.panel}>
      <CardHead title={COPY.fixes} />
      {rows.length ? (
        <StackedTable
          label={COPY.fixes}
          columns={[
            { header: C.fix },
            { header: C.before },
            { header: C.after },
            { header: C.proven, numeric: true },
          ]}
          rows={rows.map((r) => ({
            key: r.key,
            cells: [
              <span key="f" className={board.text}>
                {r.fix}
              </span>,
              <span key="b" className={board.short}>
                {r.before}
              </span>,
              <span key="a" className={board.short}>
                {r.after}
              </span>,
              <span key="p" className={board.keep}>
                {r.proven}
              </span>,
            ],
          }))}
        />
      ) : (
        <p className={board.panelNote}>{COPY.noFixes}</p>
      )}
    </Card>
  );
}

function Incidents({ rows }: { rows: ProofReport['incidents'] }) {
  const C = COPY.columns;
  return (
    <Card as="section" className={shared.panel}>
      <CardHead title={COPY.incidents} />
      {rows.length ? (
        <StackedTable
          label={COPY.incidents}
          columns={[
            { header: C.started },
            { header: C.what },
            { header: C.lasted },
            { header: C.state },
          ]}
          rows={rows.map((r) => ({
            key: r.key,
            cells: [
              <span key="s" className={board.keep}>
                {r.started}
              </span>,
              // "blocked" goes with the verdicts it rests on (FACTS I2).
              <span key="w" className={board.text} data-v2-verdicts={r.verdicts.join(' ')}>
                {r.what}
              </span>,
              <span key="l" className={board.keep}>
                {r.lasted}
              </span>,
              <StatusPill key="p" state={r.state.state}>
                {r.state.label}
              </StatusPill>,
            ],
          }))}
        />
      ) : (
        <p className={board.panelNote}>{COPY.noIncidents}</p>
      )}
    </Card>
  );
}

/** The report's PDF: made, downloaded and shared with the actions its row on the Reports page has. */
function ReportFile({ file }: { file: ProofFileView }) {
  return (
    <Card as="section" className={shared.panel}>
      <CardHead title={file.title}>
        {file.actions.map((a) => (
          <ActionControl key={a.label} action={a} size="md" />
        ))}
      </CardHead>
      <p className={board.panelNote}>
        {[file.note, file.linkUntil && `${file.linkUntil}.`].filter(Boolean).join(' ')}
      </p>
      {file.madeLink ? (
        <div className={board.sharedLink}>
          <span>{file.madeLink.label}</span>
          {/* It opens the report for whoever holds it, so it is kept out of a session recording, as on
              the Reports page (ReportsScreen.tsx). */}
          <code className="ph-no-capture" data-ph-mask="">
            {file.madeLink.url}
          </code>
          <CopyText text={file.madeLink.url} variant="default" size="md">
            {REPORTS_COPY.copyLink}
          </CopyText>
        </div>
      ) : null}
    </Card>
  );
}

/**
 * A proof report (issue #647, V2_PROOF_REPORTS_V1): where the site stands, its grades over the
 * period, the fixes proven, the incidents, and what was not measured. It asks nothing of the reader,
 * so nothing on it is orange, its PDF's controls included. `notice` is the line of a form that came back.
 */
export function ProofReportScreen({
  data,
  notice = null,
}: {
  data: ProofReportView;
  notice?: { text: string } | null;
}) {
  const { report, file } = data;
  return (
    <AccountFrame shell={data.shell} currentIs="location">
      {notice ? (
        <p className={board.note} role="status">
          {notice.text}
        </p>
      ) : null}
      {/* The lead may say "blocked": the verdicts it rests on go with it (FACTS I2). */}
      <div data-v2-verdicts={report.leadVerdicts.join(' ')}>
        <HeadlineCard h={data.headline} />
      </div>
      {file ? <ReportFile file={file} /> : null}
      <Chart chart={report.chart} note={report.chartNote} />
      <Fixes rows={report.fixes} />
      <Incidents rows={report.incidents} />
      <Card as="section" className={shared.panel}>
        <CardHead title={COPY.notMeasured} />
        <ul className={board.list}>
          {report.notMeasured.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Card>
    </AccountFrame>
  );
}
