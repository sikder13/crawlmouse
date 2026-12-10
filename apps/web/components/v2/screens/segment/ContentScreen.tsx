import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { hasPacketToCopy } from '../../../../lib/v2/view/no-packet';
import type { ContentView } from '../../../../lib/v2/view/segment/content';
import { ContentGrid } from './ContentGrid';
import { ExportCsv, FixThese, VerdictCard } from './SegmentParts';
import { SegmentShell } from './SegmentShell';
import layout from '../../layout.module.css';
import styles from './SegmentScreen.module.css';
import own from './ContentScreen.module.css';

/**
 * Content an answer engine can quote, in the 092 pattern (CTO note 094): the verdict, the section's
 * fixes, then the five checks by section with the failing pages behind each. With no free fix here,
 * the next link is the page's orange element.
 */
export function ContentScreen({ data }: { data: ContentView }) {
  const { frame, headline } = data;
  return (
    <SegmentShell frame={frame} keep={data.keep} nextPrimary={!hasPacketToCopy(data.fixes)}>
      <VerdictCard
        frame={frame}
        title={headline.title}
        pill={headline.pill}
        body={headline.body}
        tiles={data.tiles}
        coverage={data.coverage}
      />
      <FixThese fixes={data.fixes} note={data.fixesNote} asks={frame} />
      {data.grid ? (
        <Card as="section" className={styles.panel}>
          <div className={`${layout.row} ${styles.hd}`}>
            <div>
              <Heading level={2} size="s">
                {data.grid.title}
              </Heading>
              <div className={styles.sub}>
                Select a result for the pages that fail it.
                {data.measured ? ` ${data.measured}` : ''}
              </div>
            </div>
            <div className={`${layout.row} ${styles.hdActions}`}>
              <ExportCsv frame={frame} offer="Export CSV with Pro" />
            </div>
          </div>
          <div className={own.body}>
            <ContentGrid grid={data.grid} initial={data.initial} noFailing={data.noFailing} />
          </div>
        </Card>
      ) : null}
    </SegmentShell>
  );
}
