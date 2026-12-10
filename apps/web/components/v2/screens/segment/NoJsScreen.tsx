import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { hasPacketToCopy } from '../../../../lib/v2/view/no-packet';
import type { NoJsView } from '../../../../lib/v2/view/segment/nojs';
import { NoJsTable } from './NoJsTable';
import { ExportCsv, FixThese, ProLine, VerdictCard } from './SegmentParts';
import { SegmentShell } from './SegmentShell';
import layout from '../../layout.module.css';
import styles from './SegmentScreen.module.css';
import own from './NoJsScreen.module.css';
import { FullRenderControl } from '../full-render/FullRenderControl';
import type { FullRenderControlView } from '../../../../lib/v2/account/full-render-view';

/**
 * Readable without JavaScript, to d1/092: the head, the section's fixes ranked, then how much of
 * each measured page survives without scripts with the two responses behind the selected page, and
 * the Pro line.
 */

export function NoJsScreen({
  data,
  fullRender = null,
}: {
  data: NoJsView;
  /** Row 17: on a kept site's audit, the full-render control or the plan line. */
  fullRender?: FullRenderControlView | null;
}) {
  const { frame, headline } = data;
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
      <FixThese id="fixes" fixes={data.fixes} asks={frame} note={data.fixesNote ?? undefined} />
      <Card as="section" className={styles.panel}>
        <div className={`${layout.row} ${styles.hd}`}>
          <div>
            <Heading level={2} size="s">
              How much of each page survives without JavaScript
            </Heading>
            <div className={styles.sub}>
              Words in the raw HTML as a share of words a browser renders, excluding script tags.{' '}
              {data.measuredSet}
              {data.rows.length ? ' Select a row to compare the two.' : ''}
            </div>
            {fullRender ? <FullRenderControl data={fullRender} /> : null}
            {data.recordLine ? (
              <p className={own.recordLine} data-v2-addition="">
                {data.recordLine}
              </p>
            ) : null}
            {data.capLine ? (
              <p className={own.recordLine} data-v2-addition="">
                {data.capLine}
              </p>
            ) : null}
            {data.readableLine ? (
              <p className={own.recordLine} data-v2-addition="">
                {data.readableLine}
              </p>
            ) : null}
          </div>
          <div className={`${layout.row} ${styles.hdActions}`}>
            <ExportCsv frame={frame} offer={data.proLabel} />
          </div>
        </div>
        {/* With no measured page in the record there is nothing to tabulate; the line above says so. */}
        {data.rows.length ? (
          <NoJsTable rows={data.rows} initial={data.initial} missing={data.missing} />
        ) : null}
      </Card>
      <ProLine
        lead="A theme or app update can move a template to client-side rendering."
        text="Pro re-runs the audit weekly and tells you when a template breaks."
        href={frame.offerHref}
      />
    </SegmentShell>
  );
}
